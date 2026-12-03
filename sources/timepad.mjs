// Timepad — главная площадка мастер-классов, лекций и экскурсий в Петербурге.
// Публичный API требует бесплатный токен приложения (заголовок Authorization: Bearer).
// Включается переменной TIMEPAD_TOKEN; без неё источник молча пропускается.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { categoryFromText } from '../lib/postevent.mjs';

const SOURCE = 'Timepad';
const API = 'https://api.timepad.ru/v1/events.json';
const LIMIT = Number(process.env.TIMEPAD_LIMIT || 100);

// Оставляем только то, что может быть планом на вечер. Бизнес-тренинги,
// «красота и здоровье» и детские занятия в выпуск не идут.
const ALLOWED = new Set(['Искусство и культура', 'Выставки', 'Наука', 'Экскурсии и путешествия', 'Развлечения', 'Еда', 'Спорт']);
const CATEGORY_BY_TIMEPAD = {
    'Выставки': 'museum',
    'Наука': 'lecture',
    'Экскурсии и путешествия': 'games',
    'Спорт': 'active',
    'Еда': 'food',
};

export async function collect() {
    const token = process.env.TIMEPAD_TOKEN;
    if (!token) return [];

    const params = new URLSearchParams({
        limit: String(LIMIT),
        skip: '0',
        cities: 'Санкт-Петербург',
        fields: 'id,name,starts_at,ends_at,price_min,price_max,url,location,categories,description,description_short',
        sort: '+starts_at',
        starts_at_min: new Date().toISOString().slice(0, 10),
    });

    const response = await fetchText(`${API}?${params}`, {
        gap: 800,
        timeout: 20000,
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Timepad: HTTP ${response.status}`);
    const payload = JSON.parse(response.text);

    const events = [];
    for (const item of payload.values || []) {
        if (!item?.name || !item.starts_at) continue;
        const categories = (item.categories || []).map(category => category.name);
        if (categories.length && !categories.some(name => ALLOWED.has(name))) continue;

        const start = new Date(item.starts_at);
        if (Number.isNaN(start.getTime())) continue;

        const price = Number(item.price_min);
        const priceMax = Number(item.price_max);
        const free = Number.isFinite(price) && price === 0;
        const address = location(item);

        events.push({
            source: SOURCE,
            category: categoryOf(item.name, categories),
            title: oneLine(item.name),
            venue: item.location?.name || null,
            address,
            start: start.toISOString(),
            finish: item.ends_at ? new Date(item.ends_at).toISOString() : null,
            priceMin: free ? 0 : (Number.isFinite(price) ? Math.round(price) : null),
            priceMax: free ? 0 : (Number.isFinite(priceMax) && priceMax >= price ? Math.round(priceMax) : null),
            free,
            url: item.url || null,
            summary: oneLine(item.description || item.description_short || '').slice(0, 500) || null,
            tags: ['timepad'],
        });
    }
    return events;
}

function categoryOf(name, categories) {
    for (const category of categories) {
        if (CATEGORY_BY_TIMEPAD[category]) return CATEGORY_BY_TIMEPAD[category];
    }
    return categoryFromText(name);
}

function location(item) {
    const address = item.location?.address?.trim();
    if (!address) return item.location?.city || null;
    return /Санкт-Петербург/i.test(address) ? address : `Санкт-Петербург, ${address}`;
}
