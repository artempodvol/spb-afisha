// Timepad — главная площадка мастер-классов и лекций в Петербурге.
// Публичный API требует бесплатный токен приложения: без него 403.
// Включается переменной TIMEPAD_TOKEN, без неё источник молча пропускается.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { categoryFromText } from '../lib/postevent.mjs';

const SOURCE = 'Timepad';
const API = 'https://api.timepad.ru/v1/events.json';

export async function collect() {
    const token = process.env.TIMEPAD_TOKEN;
    if (!token) return [];

    const params = new URLSearchParams({
        limit: '50',
        skip: '0',
        cities: 'Санкт-Петербург',
        fields: 'id,name,starts_at,ends_at,price_min,price_max,url,location,description_short,categories,status',
        moderation_statuses: 'featured,shown',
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

    return (payload.results || []).flatMap(item => {
        if (!item?.name || !item.starts_at) return [];
        const start = new Date(item.starts_at);
        if (Number.isNaN(start.getTime())) return [];

        const price = Number(item.price_min);
        const free = Number.isFinite(price) && price === 0;
        const categories = (item.categories || []).map(category => category.name).join(' ');
        const address = item.location?.address
            ? `Санкт-Петербург, ${item.location.address}`
            : (item.location?.city ? `${item.location.city}` : null);

        return [{
            source: SOURCE,
            category: categoryFromText(`${item.name} ${categories}`),
            title: oneLine(item.name),
            venue: item.location?.name || null,
            address,
            start: start.toISOString(),
            finish: item.ends_at ? new Date(item.ends_at).toISOString() : null,
            priceMin: free ? 0 : (Number.isFinite(price) ? Math.round(price) : null),
            priceMax: free ? 0 : (Number(item.price_max) || null),
            free,
            url: item.url || null,
            summary: item.description_short ? oneLine(item.description_short).slice(0, 240) : null,
            tags: ['timepad'],
        }];
    });
}
