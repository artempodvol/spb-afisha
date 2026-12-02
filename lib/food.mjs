// Еда рядом с площадкой: ближайшие кафе и рестораны из OpenStreetMap.
// Публичный overpass-api.de перегружен, поэтому используется зеркало maps.mail.ru,
// а результаты кэшируются по координатам — повторно за площадку не платим временем.
import { db } from './db.mjs';

const MIRROR = process.env.OVERPASS_URL || 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';
const RADIUS = 900;          // метров, примерно 12 минут пешком
const WALK_KMH = 4.5;

db.exec(`CREATE TABLE IF NOT EXISTS food (
    key TEXT PRIMARY KEY, payload TEXT NOT NULL, checked TEXT NOT NULL
);`);

const KIND_LABEL = {
    cafe: 'кофейня', restaurant: 'ресторан', fast_food: 'быстрое питание',
    bar: 'бар', pub: 'паб', biergarten: 'летняя веранда',
};

function cacheKey(lat, lon) {
    return `${lat.toFixed(4)},${lon.toFixed(4)}`;
}

// points: [{ lat, lon, id }] → Map(id → { name, kind, minutes })
export async function findFood(points) {
    const valid = points.filter(point => point?.lat != null && point?.lon != null);
    const unique = new Map();
    for (const point of valid) unique.set(cacheKey(point.lat, point.lon), point);
    const result = new Map();
    const missing = [];

    for (const [key, point] of unique) {
        const row = db.prepare('SELECT payload FROM food WHERE key = ?').get(key);
        if (row) {
            const cached = JSON.parse(row.payload);
            for (const id of valid.filter(item => cacheKey(item.lat, item.lon) === key).map(item => item.id)) {
                if (cached.length) result.set(id, cached[0]);
            }
            continue;
        }
        missing.push({ key, point });
    }

    if (missing.length) {
        try {
            const places = await query(missing.map(item => item.point));
            for (const { key, point } of missing) {
                const nearest = places
                    .map(place => ({ ...place, distance: haversine(point, place) }))
                    .filter(place => place.distance <= RADIUS / 1000)
                    .sort((a, b) => a.distance - b.distance)
                    .slice(0, 3)
                    .map(place => ({
                        name: place.name,
                        kind: place.kind,
                        minutes: Math.max(2, Math.round(place.distance / WALK_KMH * 60 / 2) * 2),
                    }));
                db.prepare('INSERT OR REPLACE INTO food (key, payload, checked) VALUES (?, ?, ?)')
                    .run(key, JSON.stringify(nearest), new Date().toISOString());
                for (const id of points.filter(item => cacheKey(item.lat, item.lon) === key).map(item => item.id)) {
                    if (nearest.length) result.set(id, nearest[0]);
                }
            }
        } catch {
            // еда — приятное дополнение, без неё выпуск всё равно выйдет
        }
    }
    return result;
}

async function query(points) {
    const parts = points.map(point =>
        `node(around:${RADIUS},${point.lat},${point.lon})["amenity"~"^(cafe|restaurant|fast_food|bar|pub)$"]["name"];`);
    const body = `[out:json][timeout:25];(${parts.join('')});out center 120;`;
    const response = await fetch(MIRROR, {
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
            kind: KIND_LABEL[element.tags.amenity] || element.tags.amenity,
            lat: element.lat ?? element.center?.lat,
            lon: element.lon ?? element.center?.lon,
            cuisine: element.tags.cuisine || null,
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

