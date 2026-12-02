// Telegram через публичный RSS-мост tg.i-c-a.su: прямой t.me из этой сети
// недоступен (TCP-таймаут), а мост отдаёт те же посты. Мост строго лимитирует
// частоту, поэтому каналы читаем по одному с паузой и мягко переживаем 429.
import { fetchText } from '../lib/http.mjs';
import { oneLine, decodeEntities } from '../lib/text.mjs';
import { eventFromPost } from '../lib/postevent.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CHANNELS_FILE = fileURLToPath(new URL('../channels.json', import.meta.url));
const BRIDGE = 'https://tg.i-c-a.su/rss/';

export async function collect() {
    if (!existsSync(CHANNELS_FILE)) return [];
    const channels = JSON.parse(readFileSync(CHANNELS_FILE, 'utf8')).filter(item => item.enabled !== false);
    const events = [];
    for (const channel of channels) {
        try {
            const xml = await fetchBridge(channel.name);
            if (!xml) continue;
            for (const post of parseItems(xml)) {
                const event = postToEvent(post, channel);
                if (event) events.push(event);
            }
        } catch {
            // канал не отдался — остальные важнее
        }
    }
    return events;
}

async function fetchBridge(name, attempt = 0) {
    const response = await fetchText(`${BRIDGE}${name}`, { gap: 9000, timeout: 15000, retries: 0 });
    if (response.status === 429) {
        // мост просит подождать: одна повторная попытка, потом просто пропускаем
        if (attempt >= 1) return null;
        await new Promise(resolve => setTimeout(resolve, 45000));
        return fetchBridge(name, attempt + 1);
    }
    if (!response.ok) return null;
    return response.text;
}

function parseItems(xml) {
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => {
        const block = match[1];
        const pick = tag => {
            const raw = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(block)?.[1] || '';
            return decodeEntities(decodeEntities(raw.replace(/<!\[CDATA\[|\]\]>/g, '')));
        };
        return {
            title: pick('title'),
            description: pick('description'),
            link: pick('link'),
            pubDate: pick('pubDate'),
        };
    });
}

function postToEvent(post, channel) {
    const text = oneLine(`${post.title}\n${post.description}`);
    const external = post.description.match(/https?:\/\/(?!t\.me)[^\s<>"')]+/);
    return eventFromPost(text, {
        source: `Telegram @${channel.name}`,
        category: channel.category,
        venue: channel.venue,
        url: post.link || `https://t.me/${channel.name}`,
        booking: external ? external[0] : null,
        tags: ['telegram'],
    });
}
