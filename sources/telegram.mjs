// Telegram через публичный RSS-мост tg.i-c-a.su: прямой t.me из этой сети
// недоступен (TCP-таймаут), а мост отдаёт те же посты. Мост строго лимитирует
// частоту, поэтому каналы читаем по одному с паузой и мягко переживаем 429.
import { fetchText } from '../lib/http.mjs';
import { oneLine, decodeEntities } from '../lib/text.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CHANNELS_FILE = fileURLToPath(new URL('../channels.json', import.meta.url));
const BRIDGE = 'https://tg.i-c-a.su/rss/';

const MONTHS = {
    января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
    июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
};

const CATEGORY_HINTS = [
    [/танц|сальса|бачата|свинг|линди|милонга|бал/i, 'dance'],
    [/мюзикл|оперетт|музыкальн(ый|ая) спектакл/i, 'musical'],
    [/кинопоказ|премьера фильма|фильм|ретроспектив/i, 'cinema'],
    [/спектакл|театр|пьес/i, 'theatre'],
    [/концерт|оркестр|джаз|живая музыка|филармони/i, 'concert'],
    [/выставк|экспозиц|музе[йя]|вернисаж/i, 'museum'],
    [/лекци|встреч[аи] с|научпоп|дискусси/i, 'lecture'],
    [/мастер-класс|керамик|гончар|шелкографи|линогравюр/i, 'craft'],
    [/каток|сквош|скалодром|бадминтон|квиз|игр(а|ы) в/i, 'active'],
    [/настольн|квиз|мафия|игротек/i, 'games'],
];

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
    if (!text || text.length < 40) return null;
    if (!/петербург|спб|питер|петергоф|пушкин|кронштадт/i.test(text)) return null;

    const date = text.match(/(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?/i);
    if (!date) return null;
    const month = MONTHS[date[2].toLowerCase()];
    if (!month) return null;
    const year = date[3] ? Number(date[3]) : inferYear(month, Number(date[1]));
    const time = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    const start = new Date(`${year}-${String(month).padStart(2, '0')}-${String(date[1]).padStart(2, '0')}T${time ? time[1].padStart(2, '0') + ':' + time[2] : '19:00'}:00+03:00`);
    if (Number.isNaN(start.getTime())) return null;
    const now = Date.now();
    if (start.getTime() < now - 2 * 864e5 || start.getTime() > now + 21 * 864e5) return null;

    const priceMatch = text.match(/(\d[\d\s]{1,5})\s*(?:₽|руб)/i);
    const free = /бесплатн|вход свободн/i.test(text) && !priceMatch;
    const address = text.match(/(?:ул\.|наб\.|просп\.|пр-т|пер\.|пл\.|шоссе|бул\.)[^,.;|]{3,60}\d+[^,.;|]{0,12}/i);
    const category = CATEGORY_HINTS.find(([pattern]) => pattern.test(text))?.[1] || channel.category || 'theatre';
    const external = post.description.match(/https?:\/\/(?!t\.me)[^\s<>"')]+/);

    return {
        source: `Telegram @${channel.name}`,
        category,
        title: oneLine(post.title).replace(/^[^\p{L}\p{N}«"]+/u, '').slice(0, 140),
        venue: channel.venue || null,
        address: address ? `Санкт-Петербург, ${address[0].trim()}` : null,
        start: start.toISOString(),
        priceMin: free ? 0 : (priceMatch ? Number(priceMatch[1].replace(/\D/g, '')) : null),
        priceMax: free ? 0 : (priceMatch ? Number(priceMatch[1].replace(/\D/g, '')) : null),
        free,
        url: post.link || `https://t.me/${channel.name}`,
        booking: external ? external[0] : null,
        summary: text.slice(0, 240),
        tags: ['telegram'],
    };
}

function inferYear(month, day) {
    const now = new Date();
    const year = now.getFullYear();
    const candidate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T23:59:59+03:00`);
    return candidate.getTime() < now.getTime() - 864e5 ? year + 1 : year;
}
