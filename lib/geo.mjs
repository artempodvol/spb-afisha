// География: домашняя и рабочая точки только для расчёта дороги, геокодинг с кэшем
// в SQLite (Nominatim, не чаще 1 запроса в секунду), оценка времени в пути.

// Координаты дома и работы живут в config.local.mjs (файл в .gitignore).
// Без него берём центр города: выпуск соберётся, но дорога будет неточной.
let local = {};
try {
    local = (await import('../config.local.mjs')).default ?? {};
} catch {
    local = {};
}
export const HOME = local.home ?? { lat: 59.9343, lon: 30.3351 };
export const WORK = local.work ?? { lat: 59.9343, lon: 30.3351 };

const cache = new Map();

export function haversine(a, b) {
    const R = 6371;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 +
        Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
}

let lastNameQuery = 0;

const ABBREVIATIONS = [
    [/\bпр\./gi, 'проспект'], [/\bпросп\./gi, 'проспект'], [/\bул\./gi, 'улица'],
    [/\bнаб\./gi, 'набережная'], [/\bпл\./gi, 'площадь'], [/\bпер\./gi, 'переулок'],
    [/\bбул\./gi, 'бульвар'], [/\bш\./gi, 'шоссе'], [/\bд\.\s*/gi, 'дом '],
];

export function expandAddress(value) {
    let text = String(value);
    for (const [pattern, replacement] of ABBREVIATIONS) text = text.replace(pattern, replacement);
    return text.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
}

export async function geocode(address) {
    if (!address) return null;
    const query = expandAddress(String(address)).replace(/\s+/g, ' ').trim();
    if (!query) return null;
    if (cache.has(query)) return cache.get(query);

    const { cachedPlace, savePlace } = await import('./db.mjs');
    const cached = cachedPlace(query);
    if (cached) {
        const value = cached.lat == null ? null : { lat: cached.lat, lon: cached.lon, display: cached.display };
        cache.set(query, value);
        return value;
    }

    const wait = lastNameQuery + 1100 - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    lastNameQuery = Date.now();

    const url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' +
        encodeURIComponent(query.includes('Санкт-Петербург') ? query : `Санкт-Петербург, ${query}`);
    let value = null;
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'max-weekend-planner/1.0 (personal digest bot)' },
            signal: AbortSignal.timeout(20000),
        });
        const data = await response.json();
        if (data[0]) value = { lat: Number(data[0].lat), lon: Number(data[0].lon), display: data[0].display_name };
    } catch {
        value = null;
    }
    savePlace(query, value ?? {});
    cache.set(query, value);
    return value;
}

// Грубая, но честная оценка: пешком до 2 км, дальше метро с двумя пересадками в среднем.
// Возвращает минуты, округлённые до 5. Точный маршрут не выдумывается.
export function travelMinutes(from, to) {
    if (!to) return null;
    const km = haversine(from, to);
    let minutes;
    if (km <= 2.2) minutes = km / 4.5 * 60 + 3;
    else minutes = 10 + km / 26 * 60 + 7;
    return Math.max(5, Math.round(minutes / 5) * 5);
}
