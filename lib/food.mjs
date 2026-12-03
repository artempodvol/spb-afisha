// Еда рядом с площадкой. Два провайдера:
//   yandex — API Поиска по организациям (нужен ключ YANDEX_MAPS_KEY), даёт
//            название, категорию, режим работы и сайт;
//   osm    — Overpass (без ключа), только название и тип.
// Ключ Yandex приоритетнее: в выпуске появляется «до 22:00» и категория из карт.
import { db } from './db.mjs';

const RADIUS = 900;          // метров, примерно 12 минут пешком
const WALK_KMH = 4.5;
const CACHE_VERSION = 'v3';

db.exec(`CREATE TABLE IF NOT EXISTS food (
    key TEXT PRIMARY KEY, payload TEXT NOT NULL, checked TEXT NOT NULL
);`);

const OSM_KIND = {
    cafe: 'кофейня', restaurant: 'ресторан', fast_food: 'быстрое питание',
    bar: 'бар', pub: 'паб', biergarten: 'летняя веранда',
};

export function foodProvider() {
    return process.env.YANDEX_MAPS_KEY ? 'yandex' : 'osm';
}

// points: [{ lat, lon, id }] → Map(id → { name, kind, minutes, hours?, url? })
export async function findFood(points) {
    const valid = points.filter(point => point?.lat != null && point?.lon != null);
    const provider = foodProvider();
    const result = new Map();
    const missing = [];

    for (const point of valid) {
        const key = `${CACHE_VERSION}|${provider}|${point.lat.toFixed(4)},${point.lon.toFixed(4)}`;
        const row = db.prepare('SELECT payload FROM food WHERE key = ?').get(key);
        if (row) {
            const cached = JSON.parse(row.payload);
            if (cached.length) result.set(point.id, cached[0]);
            continue;
        }
        missing.push({ key, point });
    }
    if (!missing.length) return result;

    let places = [];
    let usedProvider = provider;
    try {
        places = provider === 'yandex' ? await yandexPlaces(missing) : await osmPlaces(missing);
    } catch {
        // Яндекс не ответил — пробуем OSM, чтобы выпуск не остался без еды.
        // Результат кэшируем как osm, иначе он «отравит» кэш для настоящего ключа.
        if (provider === 'yandex') {
            usedProvider = 'osm';
            try { places = await osmPlaces(missing); } catch { places = []; }
        }
    }

    for (const { point } of missing) {
        const key = `${CACHE_VERSION}|${usedProvider}|${point.lat.toFixed(4)},${point.lon.toFixed(4)}`;
        const nearest = places
            .map(place => ({ ...place, distance: haversine(point, place) }))
            .filter(place => place.distance <= RADIUS / 1000)
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 3)
            .map(place => ({
                name: place.name,
                kind: place.kind,
                minutes: Math.max(2, Math.round(place.distance / WALK_KMH * 60 / 2) * 2),
                hours: place.hours || null,
                url: place.url || null,
            }));
        db.prepare('INSERT OR REPLACE INTO food (key, payload, checked) VALUES (?, ?, ?)')
            .run(key, JSON.stringify(nearest), new Date().toISOString());
        const forPoint = valid.filter(item => item.id === point.id);
        if (nearest.length) for (const item of forPoint) result.set(item.id, nearest[0]);
    }
    return result;
}

// --- Яндекс: API Поиска по организациям -------------------------------------
// Один запрос на площадку: ищем «кафе» в прямоугольнике вокруг точки.
async function yandexPlaces(points) {
    const key = process.env.YANDEX_MAPS_KEY;
    const collected = [];
    for (const { point } of points) {
        const span = 0.016; // ~900 м по долготе на широте Петербурга
        const url = new URL('https://search-maps.yandex.ru/v1/');
        url.searchParams.set('apikey', key);
        url.searchParams.set('text', 'кафе ресторан');
        url.searchParams.set('type', 'biz');
        url.searchParams.set('lang', 'ru_RU');
        url.searchParams.set('results', '20');
        url.searchParams.set('ll', `${point.lon},${point.lat}`);
        url.searchParams.set('spn', `${span},${span / 2}`);

        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`Yandex Maps: HTTP ${response.status}`);
        const payload = await response.json();
        for (const feature of payload.features || []) {
            const meta = feature.properties?.CompanyMetaData;
            const [lon, lat] = feature.geometry?.coordinates || [];
            if (!meta?.name || lat == null) continue;
            collected.push({
                name: meta.name,
                kind: meta.Categories?.[0]?.name?.toLowerCase() || 'кафе',
                hours: shortenHours(meta.Hours?.text),
                url: meta.url || null,
                lat,
                lon,
            });
        }
        await new Promise(resolve => setTimeout(resolve, 300));
    }
    return collected;
}

// «ежедневно, 10:00–22:00» → «до 22:00»; круглосуточно так и оставляем.
function shortenHours(text) {
    if (!text) return null;
    if (/круглосуточ/i.test(text)) return 'круглосуточно';
    const match = text.match(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/);
    return match ? `до ${match[2]}` : null;
}

// «24/7» → круглосуточно; «Mo-Su 07:30-00:30» → до 00:30;
// сложные расписания берём по последнему интервалу.
function shortenOsmHours(value) {
    if (!value) return null;
    if (/24\/7|Mo-Su 00:00-24:00/i.test(value)) return 'круглосуточно';
    const pairs = [...String(value).matchAll(/(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})/g)];
    if (!pairs.length) return null;
    return `до ${pairs[pairs.length - 1][2]}`;
}

// --- OSM: Overpass -----------------------------------------------------------
async function osmPlaces(points) {
    const parts = points.map(({ point }) =>
        `node(around:${RADIUS},${point.lat},${point.lon})["amenity"~"^(cafe|restaurant|fast_food|bar|pub)$"]["name"];`);
    const body = `[out:json][timeout:25];(${parts.join('')});out center 120;`;
    const response = await fetch(process.env.OVERPASS_URL || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', {
        method: 'POST',
        headers: {
            'User-Agent': 'max-weekend-planner/1.0 (personal digest)',
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
        },
        body: 'data=' + encodeURIComponent(body),
        signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Overpass: HTTP ${response.status}`);
    const payload = await response.json();
    return (payload.elements || [])
        .filter(element => element.tags?.name)
        .map(element => ({
            name: element.tags.name,
            kind: OSM_KIND[element.tags.amenity] || element.tags.amenity,
            hours: shortenOsmHours(element.tags.opening_hours),
            url: element.tags.website || null,
            lat: element.lat ?? element.center?.lat,
            lon: element.lon ?? element.center?.lon,
        }))
        .filter(place => place.lat != null);
}

function haversine(a, b) {
    const R = 6371;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}
