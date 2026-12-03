// Telegram напрямую через t.me/s/<канал> — работает, если есть локальный прокси.
// Без прокси источник молча выключается, остаётся офлайн-импорт экспорта.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { curlText, detectProxy } from '../lib/proxyhttp.mjs';
import { eventFromPost } from '../lib/postevent.mjs';
import { decodeEntities, oneLine } from '../lib/text.mjs';

const CHANNELS_FILE = fileURLToPath(new URL('../channels.json', import.meta.url));

export async function collect() {
    const proxy = await detectProxy();
    if (!proxy) return [];
    if (!existsSync(CHANNELS_FILE)) return [];

    const channels = JSON.parse(readFileSync(CHANNELS_FILE, 'utf8'))
        .filter(channel => channel.enabled !== false);
    const events = [];

    for (const channel of channels) {
        try {
            const html = curlText(`https://t.me/s/${channel.name}`, { proxy, timeout: 25 });
            for (const post of parsePosts(html, channel.name)) {
                const event = eventFromPost(post.text, {
                    source: `Telegram @${channel.name}`,
                    url: post.url,
                    category: channel.category || 'theatre',
                    tags: ['telegram'],
                });
                if (event) events.push(event);
            }
        } catch {
            // канал не открылся — остальные важнее
        }
    }
    return events;
}

// Разметка t.me/s: каждая публикация — блок tgme_widget_message_wrap
// с текстом внутри tgme_widget_message_text и датой в <time datetime="...">.
export function parsePosts(html, channel) {
    const posts = [];
    const blocks = html.split('tgme_widget_message_wrap');
    for (const block of blocks.slice(1)) {
        const textMatch = block.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
        const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/);
        const idMatch = block.match(/data-post="[^/]+\/(\d+)"/);
        if (!textMatch || !timeMatch) continue;
        const text = oneLine(decodeEntities(textMatch[1]
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')));
        if (!text) continue;
        posts.push({
            text,
            datetime: timeMatch[1],
            url: idMatch ? `https://t.me/${channel}/${idMatch[1]}` : `https://t.me/${channel}`,
        });
    }
    return posts;
}
