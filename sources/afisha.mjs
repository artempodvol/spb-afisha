// Яндекс Афиша. Публичного API для афиши нет (robots.txt закрывает /api),
// поэтому работаем по-честному: sitemap даёт список страниц событий, каждая
// страница отдаёт schema.org Event с площадкой, координатами, ценами и сеансами.
//
// Схема экономит трафик: sitemap перечитываем раз в неделю, а страницы
// обходим порциями по курсору — 30 страниц за прогон вместо тысяч.
import { fetchText } from '../lib/http.mjs';
import { db } from '../lib/db.mjs';
import { oneLine } from '../lib/text.mjs';
import { pickImage } from '../lib/candidate.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

const CACHE = join(process.env.PIPELINE_DATA || join(process.cwd(), '.data'), 'afisha-urls.json');
const PAGE_BUDGET = Number(process.env.AFISHA_PAGES || 40);
const PLACE_BUDGET = Number(process.env.AFISHA_PLACES || 12);
const PLACE_EVENTS = Number(process.env.AFISHA_PLACE_EVENTS || 10);
const CACHE_DAYS = 7;
const CITY = '/saint-petersburg/';

const CATEGORY_BY_PATH = [
    ['/concert/', 'concert'], ['/theatre/', 'theatre'], ['/musical/', 'musical'],
    ['/standup/', 'concert'], ['/show/', 'theatre'], ['/exhibition/', 'museum'],
    ['/festival/', 'concert'], ['/circus/', 'theatre'], ['/kids/', 'theatre'],
    ['/sport/', 'active'], ['/dance/', 'dance'], ['/event/', 'theatre'],
];

export async function collect() {
    const { urls, places } = await index();
    if (!urls.length) return [];

    const events = [];
    const seen = new Set();

    // 1. Прямые карточки событий — по курсору.
    const cursor = loadCursor();
    const slice = Array.from({ length: Math.min(PAGE_BUDGET, urls.length) }, (_, offset) => urls[(cursor + offset) % urls.length]);
    saveCursor((cursor + slice.length) % urls.length);

    for (const url of slice) {
        try {
            const { text: html } = await fetchText(url, { gap: 900, timeout: 20000, retries: 1 });
            const event = parse(html, url);
            if (event) { events.push(event); seen.add(url); }
        } catch {
            // страница не открылась — остальные важнее
        }
    }

    // 2. Страницы площадок: каждый зал отдаёт сразу список своих событий.
    //    Так покрытие растёт в разы быстрее, чем обходом карточек по одной.
    if (Array.isArray(places) && places.length) {
        const placeCursor = loadPlaceCursor();
        const placeSlice = Array.from({ length: Math.min(PLACE_BUDGET, places.length) },
            (_, offset) => places[(placeCursor + offset) % places.length]);
        savePlaceCursor((placeCursor + placeSlice.length) % places.length);

        const found = [];
        for (const place of placeSlice) {
            try {
                const { text: html } = await fetchText(place, { gap: 900, timeout: 20000, retries: 1 });
                for (const [, href] of html.matchAll(/href="(\/saint-petersburg\/[a-z-]+\/[a-z0-9-]+\/)"/g)) {
                    const url = 'https://afisha.yandex.ru' + href;
                    if (seen.has(url)) continue;
                    if (/\/places\/|\/selections\//.test(url)) continue;
                    if (!CATEGORY_BY_PATH.some(([path]) => url.includes(path))) continue;
                    found.push(url);
                }
            } catch {
                // площадка не открылась — идём дальше
            }
        }

        for (const url of [...new Set(found)].slice(0, PLACE_EVENTS)) {
            try {
                const { text: html } = await fetchText(url, { gap: 900, timeout: 20000, retries: 1 });
                const event = parse(html, url);
                if (event) events.push(event);
            } catch {
                // пропускаем карточку
            }
        }
    }

    return events;
}

async function index() {
    if (existsSync(CACHE)) {
        try {
            const cached = JSON.parse(readFileSync(CACHE, 'utf8'));
            const age = (Date.now() - Date.parse(cached.fetched)) / 864e5;
            if (Array.isArray(cached.urls) && age < CACHE_DAYS) {
                return { urls: shuffle(cached.urls), places: shuffle(cached.places || []) };
            }
        } catch {
            // битый кэш — пересоберём
        }
    }
    const indexResponse = await fetchText('https://afisha.yandex.ru/sitemap.xml', { gap: 1000, timeout: 20000 });
    const files = [...indexResponse.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]).slice(0, 6);
    const urls = new Set();
    const places = new Set();
    for (const file of files) {
        try {
            const { text } = await fetchText(file, { gap: 1500, timeout: 40000 });
            for (const [, url] of text.matchAll(/<loc>([^<]+)<\/loc>/g)) {
                if (!url.includes(CITY)) continue;
                if (/\/selections\//.test(url)) continue;
                if (/\/places\//.test(url)) { places.add(url); continue; }
                if (!CATEGORY_BY_PATH.some(([path]) => url.includes(path))) continue;
                urls.add(url);
            }
        } catch {
            // один файл карты не отдался — остальные обработаем
        }
    }
    const list = shuffle([...urls]);
    const placeList = shuffle([...places]);
    mkdirSync(dirname(CACHE), { recursive: true });
    try {
        writeFileSync(CACHE, JSON.stringify({ fetched: new Date().toISOString(), urls: list, places: placeList }), 'utf8');
    } catch {
        // кэш не критичен
    }
    return { urls: list, places: placeList };
}

function loadCursor() {
    return Number(db.prepare("SELECT value FROM prefs WHERE key='afisha_cursor'").get()?.value || 0);
}

function loadPlaceCursor() {
    return Number(db.prepare("SELECT value FROM prefs WHERE key='afisha_place_cursor'").get()?.value || 0);
}

function savePlaceCursor(value) {
    db.prepare("INSERT INTO prefs (key, value) VALUES ('afisha_place_cursor', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .run(String(value));
}

function saveCursor(value) {
    db.prepare("INSERT INTO prefs (key, value) VALUES ('afisha_cursor', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .run(String(value));
}

function parse(html, url) {
    const block = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
        .map(match => { try { return JSON.parse(match[1]); } catch { return null; } })
        .filter(Boolean)
        .find(node => String(node['@type'] || '').endsWith('Event'));
    if (!block?.name) return null;

    // Сеансы лежат в разметке ISO-строками; берём ближайший будущий.
    const now = Date.now();
    const sessions = [...new Set([...html.matchAll(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/g)].map(match => match[1]))]
        .map(value => new Date(value + ':00+03:00'))
        .filter(date => !Number.isNaN(date.getTime()) && date.getTime() > now - 3600e3 && date.getTime() < now + 21 * 864e5)
        .sort((a, b) => a - b);
    const start = sessions[0] || (block.startDate ? new Date(block.startDate) : null);
    if (!start || start.getTime() < now - 3600e3) return null;

    const category = CATEGORY_BY_PATH.find(([path]) => url.includes(path))?.[1] || 'theatre';
    const low = Number(block.offers?.lowPrice);
    const high = Number(block.offers?.highPrice);
    const known = Number.isFinite(low) && low >= 30;
    const venue = block.location?.name || null;
    const street = block.location?.address?.streetAddress || null;

    return {
        source: 'Яндекс Афиша',
        category,
        title: oneLine(block.name),
        venue,
        address: street ? `Санкт-Петербург, ${street}` : null,
        start: start.toISOString(),
        priceMin: known ? Math.round(low) : null,
        priceMax: known ? Math.round(Number.isFinite(high) && high >= low ? high : low) : null,
        free: false,
        url,
        image: pickImage(block.image),
        summary: block.description ? oneLine(block.description).slice(0, 240) : null,
        tags: ['afisha'],
    };
}

// Перемешиваем детерминированно: иначе курсор годами ходил бы по началу
// алфавитного списка и до театров дело бы не дошло.
function shuffle(urls) {
    return urls.map(url => ({ url, key: hash(url) }))
        .sort((a, b) => a.key - b.key)
        .map(item => item.url);
}

function hash(value) {
    let result = 2166136261;
    for (let index = 0; index < value.length; index++) {
        result ^= value.charCodeAt(index);
        result = Math.imul(result, 16777619);
    }
    return result >>> 0;
}

