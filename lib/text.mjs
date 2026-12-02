// Разбор HTML в текст и мелкие текстовые утилиты.

const named = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…',
    copy: '©', deg: '°', times: '×', middot: '·', bull: '•', euro: '€',
};

export function decodeEntities(value) {
    return String(value)
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
        .replace(/&([a-z]+);/gi, (whole, name) => named[name.toLowerCase()] ?? whole);
}

export function stripTags(html) {
    return decodeEntities(String(html)
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
        .replace(/<[^>]+>/g, ' '));
}

export function clean(value) {
    return stripTags(value).replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

export function oneLine(value) {
    return clean(value).replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

export function clip(value, length) {
    const text = String(value || '').trim();
    if (text.length <= length) return text;
    const cut = text.slice(0, length - 1);
    return cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

export function parseMoney(text) {
    // «1 200 ₽», «600 руб.», «от 1500», «2000–2500»
    const matches = [...String(text).matchAll(/(\d[\d\s ]{1,6})\s*(?:₽|руб|р\.)/gi)]
        .map(match => Number(match[1].replace(/\D/g, '')))
        .filter(value => Number.isFinite(value) && value > 0 && value < 200000);
    if (!matches.length) return null;
    return { min: Math.min(...matches), max: Math.max(...matches) };
}

export function formatMoney(value) {
    return new Intl.NumberFormat('ru-RU').format(Math.round(value)) + ' ₽';
}

export function formatDate(iso) {
    const date = new Date(iso);
    return new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Europe/Moscow', weekday: 'short', day: 'numeric', month: 'long',
    }).format(date).replace(' г.', '');
}

export function formatTime(iso) {
    return new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
}

export function plural(number, one, few, many) {
    const mod10 = number % 10;
    const mod100 = number % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
    return many;
}
