// Извлечение события из текста поста (VK, Telegram, выгрузки).
// Соцсети дают «сырой» текст, поэтому здесь не только дата, но и попытка
// вытащить недостающее: место, адрес, цену и ссылку на билеты.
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

// «Дорогие друзья!», «Коллеги,» — это не начало названия.
const GREETING = /^(дорогие\s+друзья|друзья|коллеги|уважаемые\s+коллеги|уважаемые|привет)[!)!,.\s—-]*/i;
// Маркетинговые зачины: такие посты почти никогда не про конкретный план.
const MARKETING = /^(продолжаем|пока\s|меньше месяца|вместе с|спешим|рады сообщить|напоминаем|не забудьте|успейте)/i;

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

    const details = extractDetails(flat);
    const title = pickTitle(flat, details.venue);

    return {
        source: meta.source,
        category: categoryFromText(`${flat} ${title}`, meta.category),
        title,
        venue: meta.venue || details.venue,
        address: details.address,
        start: start.toISOString(),
        priceMin: details.free ? 0 : details.price,
        priceMax: details.free ? 0 : details.price,
        free: details.free,
        url: meta.url,
        booking: meta.booking || details.booking,
        summary: flat.slice(0, 240),
        tags: meta.tags || [],
    };
}

// Недостающая информация из текста: «Место:», «Адрес:», «Стоимость:», ссылки.
export function extractDetails(text) {
    const venue = text.match(/(?:место|где|локация|площадка)\s*[:\-–]\s*([^.;|\n]{3,70})/i)?.[1];
    const addressLine = text.match(/(?:адрес)\s*[:\-–]\s*([^.;|\n]{5,90})/i)?.[1];
    const street = text.match(/(?:ул\.|наб\.|просп\.|пр-т|пер\.|пл\.|шоссе|бул\.)[^.;|]{3,60}\d+[^.;|]{0,12}/i)?.[0];

    const money = text.match(/(?:стоимость|цена|вход|билеты?|билет)\s*[:\-–]?\s*(?:от\s*)?(\d[\d\s]{1,5})\s*(?:₽|руб)?/i);
    const free = /бесплатн|вход свободн|без оплаты/i.test(text);
    const priceValue = money ? Number(money[1].replace(/\D/g, '')) : null;
    const price = Number.isFinite(priceValue) && priceValue >= 30 ? priceValue : null;

    const link = text.match(/https?:\/\/(?!vk\.com|t\.me)[^\s<>"'«)]+/)?.[0] || null;

    let address = null;
    if (addressLine) address = withCity(addressLine);
    else if (street) address = withCity(street);

    return {
        venue: venue ? oneLine(venue).replace(/^[«"']|[»"']$/g, '') : null,
        address,
        price,
        free: free && price == null,
        booking: link,
    };
}

function withCity(value) {
    const trimmed = oneLine(value);
    return /Санкт-Петербург|СПб/i.test(trimmed) ? trimmed : `Санкт-Петербург, ${trimmed}`;
}

// Заголовок: первое осмысленное предложение, без приветствий и маркетинга.
function pickTitle(text, venue) {
    const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(part => part.trim()).filter(Boolean);
    for (const sentence of sentences) {
        const cleaned = oneLine(sentence)
            .replace(GREETING, '')
            .replace(/^#[\wёЁ_]+\s*/u, '')
            .replace(/^рубрика\s*[«"][^»"]*[»"]\s*[.:—-]?\s*/i, '')
            .replace(/^[^\p{L}\p{N}«"]+/u, '')
            .trim();
        if (cleaned.length < 18 || MARKETING.test(cleaned)) continue;
        if (/^https?:/i.test(cleaned)) continue;
        if (/^\d{1,2}\s+[а-яё]+/i.test(cleaned) && cleaned.length < 30) continue;
        // «хочу поделиться анонсом» — тоже служебный зачин
        if (/^(хочу поделиться|делюсь|делимся|спешу поделиться)/i.test(cleaned)) continue;
        // «Санкт-Петербург, 6 декабря в 19:00» — это не название
        if (/^(Санкт-Петербург|СПб|Питер)(?=[,\s.]|$)/i.test(cleaned) && cleaned.length < 60) continue;
        if (/^\d{1,2}\s+[а-яё]+.*\d{1,2}:\d{2}/i.test(cleaned) && cleaned.length < 60) continue;
        return clipTitle(cleaned);
    }
    return clipTitle(venue ? oneLine(venue) : text);
}

function clipTitle(value) {
    const text = oneLine(value);
    if (text.length <= 90) return text;
    const cut = text.slice(0, 89);
    return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

function inferYear(month, day) {
    const now = new Date();
    const year = now.getFullYear();
    const candidate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T23:59:59+03:00`);
    return candidate.getTime() < now.getTime() - 864e5 ? year + 1 : year;
}
