// Единый формат события, который обязаны вернуть все источники.
import { createHash } from 'node:crypto';

export const CATEGORY_LABELS = {
    dance: 'Танцы',
    musical: 'Мюзикл',
    cinema: 'Кино',
    theatre: 'Театр',
    concert: 'Живая музыка',
    active: 'Активный отдых',
    craft: 'Мастер-класс',
    lecture: 'Лекция',
    museum: 'Выставка',
    food: 'Еда',
    games: 'Игры',
};

export const CATEGORIES = Object.keys(CATEGORY_LABELS);

// Для «идёт до <даты>» старт подставляется текущим временем, поэтому id
// считаем по дате окончания: иначе событие каждый день было бы новым.
export function makeId(source, title, start, finish) {
    const key = `${source}|${title}|${finish || start}`.toLocaleLowerCase('ru');
    return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

// Картинки в разметке бывают строкой, массивом строк и массивом объектов.
export function pickImage(value) {
    if (!value) return null;
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
        const url = typeof item === 'string' ? item : item?.url || item?.contentUrl;
        if (url && /^https:\/\//.test(url)) return url;
    }
    return null;
}

export function normalizeEvent(input) {
    if (!input || !input.title || !input.start) return null;
    const start = new Date(input.start);
    if (Number.isNaN(start.getTime())) return null;
    const finish = input.finish ? new Date(input.finish) : null;
    const category = CATEGORIES.includes(input.category) ? input.category : 'theatre';
    const priceMin = Number.isFinite(input.priceMin) ? Math.round(input.priceMin) : null;
    const priceMax = Number.isFinite(input.priceMax) ? Math.round(input.priceMax) : priceMin;
    const free = input.free ?? (priceMin === 0);
    return {
        id: makeId(input.source, input.title, start.toISOString(), finish ? finish.toISOString() : null),
        source: String(input.source),
        category,
        title: String(input.title).trim().slice(0, 160),
        venue: input.venue ? String(input.venue).trim() : null,
        address: input.address ? String(input.address).trim() : null,
        start: start.toISOString(),
        finish: finish && !Number.isNaN(finish.getTime()) ? finish.toISOString() : null,
        priceMin: free ? 0 : priceMin,
        priceMax: free ? 0 : (priceMax ?? priceMin),
        free: Boolean(free),
        url: input.url || null,
        booking: input.booking || null,
        image: pickImage(input.image),
        summary: input.summary ? String(input.summary).replace(/\s+/g, ' ').trim().slice(0, 400) : null,
        tags: Array.isArray(input.tags) ? input.tags.slice(0, 6) : [],
        checked: new Date().toISOString(),
    };
}
