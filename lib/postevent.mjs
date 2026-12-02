// Извлечение события из текста поста (Telegram, VK, новости).
// Детерминированно: без модели, только даты, время, цена, адрес и ключевые слова.
import { oneLine } from './text.mjs';

const MONTHS = {
    января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
    июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12,
};

const CATEGORY_HINTS = [
    [/танц|сальса|бачата|свинг|линди|милонга|бал\b/i, 'dance'],
    [/мюзикл|оперетт|музыкальн(ый|ая) спектакл/i, 'musical'],
    [/кинопоказ|премьера фильма|ретроспектив|показ фильм/i, 'cinema'],
    [/спектакл|пьес|театр/i, 'theatre'],
    [/концерт|оркестр|джаз|живая музыка|филармони/i, 'concert'],
    [/выставк|экспозиц|музе[йя]|вернисаж/i, 'museum'],
    [/лекци|научпоп|дискусси|встреча с/i, 'lecture'],
    [/мастер-класс|керамик|гончар|шелкографи|линогравюр/i, 'craft'],
    [/каток|сквош|скалодром|бадминтон|боулинг/i, 'active'],
    [/настольн|квиз|мафия|игротек/i, 'games'],
];

export function categoryFromText(text, fallback = 'theatre') {
    return CATEGORY_HINTS.find(([pattern]) => pattern.test(text))?.[1] || fallback;
}

// Возвращает событие или null, если в тексте нет разборчивой даты.
export function eventFromPost(text, meta) {
    const flat = oneLine(text);
    if (!flat || flat.length < 40) return null;
    if (!/петербург|спб|питер|петергоф|пушкин|кронштадт/i.test(flat)) return null;

    const date = flat.match(/(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4}))?/i);
    if (!date) return null;
    const month = MONTHS[date[2].toLowerCase()];
    if (!month) return null;

    const year = date[3] ? Number(date[3]) : inferYear(month, Number(date[1]));
    const time = flat.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    const start = new Date(`${year}-${String(month).padStart(2, '0')}-${String(date[1]).padStart(2, '0')}T${time ? time[1].padStart(2, '0') + ':' + time[2] : '19:00'}:00+03:00`);
    if (Number.isNaN(start.getTime())) return null;

    const now = Date.now();
    if (start.getTime() < now - 2 * 864e5 || start.getTime() > now + 21 * 864e5) return null;

    const priceMatch = flat.match(/(\d[\d\s]{1,5})\s*(?:₽|руб)/i);
    const free = /бесплатн|вход свободн/i.test(flat) && !priceMatch;
    const address = flat.match(/(?:ул\.|наб\.|просп\.|пр-т|пер\.|пл\.|шоссе|бул\.)[^,.;|]{3,60}\d+[^,.;|]{0,12}/i);
    const price = priceMatch ? Number(priceMatch[1].replace(/\D/g, '')) : null;

    return {
        source: meta.source,
        category: categoryFromText(flat, meta.category),
        title: oneLine(meta.title || flat.split(/[.!?\n]/)[0]).slice(0, 140),
        venue: meta.venue || null,
        address: address ? `Санкт-Петербург, ${address[0].trim()}` : null,
        start: start.toISOString(),
        priceMin: free ? 0 : price,
        priceMax: free ? 0 : price,
        free,
        url: meta.url,
        booking: meta.booking || null,
        summary: flat.slice(0, 240),
        tags: meta.tags || [],
    };
}

function inferYear(month, day) {
    const now = new Date();
    const year = now.getFullYear();
    const candidate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T23:59:59+03:00`);
    return candidate.getTime() < now.getTime() - 864e5 ? year + 1 : year;
}
