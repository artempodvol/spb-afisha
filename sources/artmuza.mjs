// Музей современного искусства АРТМУЗА: выставки, мастер-классы, встречи.
// Список событий рендерится на сервере, карточка размечена schema.org Event,
// но дата в ней в русском формате «12.11.26», а цены нет — только флаг free.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';

const SOURCE = 'АРТМУЗА';
const BASE = 'https://artmuza.spb.ru';
const PAGES = ['/events/', '/events/segodnya/'];
const MAX_EVENTS = 12;

const CATEGORY = [
    [/мастер-класс|мк\b|керамик|гончар|рисун|скетч|печат|линогравюр/i, 'craft'],
    [/лекци|лектор|встреч|дискусси|разговор/i, 'lecture'],
    [/концерт|музык|джаз|квартет/i, 'concert'],
    [/спектакл|театр/i, 'theatre'],
    [/выставк|экспозиц|вернисаж/i, 'museum'],
];

export async function collect() {
    const links = new Map();
    for (const page of PAGES) {
        try {
            const { text: html } = await fetchText(BASE + page, { gap: 1200, timeout: 20000 });
            for (const [, href] of html.matchAll(/href="(https:\/\/artmuza\.spb\.ru\/events\/\d+-[^"?]+\.html)/g)) {
                links.set(href, true);
            }
            for (const [, href] of html.matchAll(/href="(\/events\/\d+-[^"?]+\.html)"/g)) {
                links.set(BASE + href, true);
            }
        } catch {
            // страница не открылась — попробуем следующую
        }
    }

    const events = [];
    for (const url of [...links.keys()].slice(0, MAX_EVENTS)) {
        if (/gorod-masterov/.test(url)) continue; // баннер, а не событие
        try {
            const { text: html } = await fetchText(url, { gap: 700, timeout: 15000, retries: 1 });
            const event = parse(html, url);
            if (event) events.push(event);
        } catch {
            // одна карточка не открылась — остальные важнее
        }
    }
    return events;
}

function parse(html, url) {
    const node = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
        .map(match => { try { return JSON.parse(match[1]); } catch { return null; } })
        .filter(Boolean)
        .find(item => item['@type'] === 'Event');
    if (!node?.name) return null;

    const start = parseRussianDate(node.startDate);
    if (!start) return null;
    const finish = parseRussianDate(node.endDate);
    const now = Date.now();
    if (finish && finish.getTime() < now) return null;
    // У выставки нет даты окончания: она уже открыта, а когда закроется — неизвестно.
    const openNow = !finish && start.getTime() < now;

    const free = String(node.isAccessibleForFree) === 'true';
    return {
        source: SOURCE,
        category: CATEGORY.find(([pattern]) => pattern.test(node.name))?.[1] || 'museum',
        title: oneLine(node.name),
        venue: 'АРТМУЗА',
        address: node.location?.address?.streetAddress
            ? `Санкт-Петербург, ${node.location.address.streetAddress}`
            : 'Санкт-Петербург, 13-я линия В. О., 70-72',
        start: (finish ? start : new Date()).toISOString(),
        finish: finish ? finish.toISOString() : null,
        priceMin: free ? 0 : null,
        priceMax: free ? 0 : null,
        free,
        url,
        image: typeof node.image === 'string' ? node.image : null,
        summary: node.description ? oneLine(node.description).slice(0, 200) : null,
        tags: openNow ? ['artmuza', 'сейчас'] : ['artmuza'],
    };
}

// «12.11.26» и «12.11.2026» → дата по Москве.
function parseRussianDate(value) {
    const match = String(value || '').trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
    if (!match) return null;
    const [, day, month, rawYear] = match;
    const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    const date = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T12:00:00+03:00`);
    return Number.isNaN(date.getTime()) ? null : date;
}
