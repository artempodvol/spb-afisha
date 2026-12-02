// KudaGo: широкий городской агрегатор. Публичный API закрыт, поэтому работаем по HTML:
// список раздела лежит в schema.org ItemList, карточка события — в schema.org Event.
//
// Важно: у KudaGo карточка «вечнозелёная» — startDate это дата появления в афише,
// endDate — конец сезона. Точных сеансов там нет, поэтому берём только форматы,
// где честно работает «идёт до <даты>»: выставки, инсталляции, игры, активный отдых.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { pickImage } from '../lib/candidate.mjs';

const SECTIONS = [
    { path: 'events/exhibition', category: 'museum' },
    { path: 'events/recreation', category: 'active' },
    { path: 'events/quest', category: 'games' },
    { path: 'events/entertainment', category: 'games' },
];

const LIMIT_PER_SECTION = 6;

export async function collect() {
    const enabled = process.env.KUDAGO_SECTIONS
        ? SECTIONS.filter(section => process.env.KUDAGO_SECTIONS.split(',').includes(section.path))
        : SECTIONS;

    const links = new Map();
    for (const section of enabled) {
        try {
            const { text: html } = await fetchText(`https://kudago.com/spb/${section.path}/`, { gap: 2200 });
            const found = [...html.matchAll(/"@type":"ListItem","position":\d+,"url":"(https:\/\/kudago\.com\/spb\/(?:event|place)\/[^"]+)"/g)]
                .map(match => match[1]).slice(0, LIMIT_PER_SECTION);
            for (const url of found) if (!links.has(url)) links.set(url, section.category);
        } catch {
            // один упавший раздел не должен ронять выпуск
        }
    }

    const events = [];
    for (const [url, category] of links) {
        try {
            const { text: html } = await fetchText(url, { gap: 2200, timeout: 15000 });
            const event = parseEvent(html, url, category);
            if (event) events.push(event);
        } catch {
            // карточка не открылась — остальные важнее
        }
    }
    return events;
}

function parseEvent(html, url, category) {
    const nodes = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
        .map(match => { try { return JSON.parse(match[1]); } catch { return null; } })
        .filter(Boolean);
    const node = nodes.find(item => item['@type'] === 'Event');
    if (!node?.name || !node.startDate) return null;

    const now = Date.now();
    const finish = node.endDate ? new Date(node.endDate) : null;
    if (!finish || finish.getTime() < now) return null;

    const venueBlock = html.match(/<big>Адрес<\/big>([\s\S]{0,160}?)<\/div>/);
    const venue = venueBlock ? oneLine(venueBlock[1]) : null;
    const address = html.match(/class="addressItem[^"]*"[^>]*>([^<]+)</)?.[1];
    const price = Number(node.offers?.price);
    // 5 ₽ в разметке — это заглушка, а не билет: слишком мелкие суммы не берём.
    const priceKnown = Number.isFinite(price) && price >= 30 && price < 100000;

    return {
        source: 'KudaGo',
        category,
        title: oneLine(node.name),
        venue,
        address: address ? `Санкт-Петербург, ${oneLine(address)}` : null,
        start: new Date().toISOString(),
        finish: finish.toISOString(),
        priceMin: priceKnown ? Math.round(price) : null,
        priceMax: priceKnown ? Math.round(price) : null,
        free: priceKnown && price === 0,
        url,
        image: pickImage(node.image),
        summary: node.description ? oneLine(node.description).slice(0, 240) : null,
        tags: ['идёт до ' + new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(finish)],
    };
}
