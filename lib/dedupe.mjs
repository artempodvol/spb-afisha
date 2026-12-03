// Дедупликация: одно и то же событие приходит из разных источников под разными
// названиями («Дива» и «Премьера фэнтези-драмы «Дива» в «Авроре»»).
// Сравниваем в пределах одного дня: одинаковое название в разные дни — разные события.

const NOISE = new Set([
    'премьера', 'премьерный', 'показ', 'концерт', 'спектакль', 'выставка', 'фестиваль',
    'вечер', 'встреча', 'тур', 'шоу', 'мюзикл', 'большой', 'новый', 'новогодний',
    'международный', 'всероссийский', 'городской', 'тематический', 'живой', 'музыкальный',
]);

const STOP = new Set([
    'в', 'на', 'и', 'с', 'по', 'для', 'от', 'до', 'из', 'к', 'о', 'об', 'при', 'же',
    'the', 'a', 'of', 'and', 'to', 'in',
]);

export function normalizeTitle(title) {
    return String(title || '')
        .toLowerCase()
        .replace(/[«»"'“”„]/g, ' ')
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .split(/\s+/)
        .map(word => word.trim())
        .filter(word => word.length > 2 && !isNoise(word) && !STOP.has(word))
        .join(' ')
        .trim();
}

// Шумовые слова бывают в разных падежах: «премьера»/«премьеры», «спектакль»/«спектакля».
// Сравниваем по корню — первые пять букв.
function isNoise(word) {
    for (const noise of NOISE) {
        if (word === noise) return true;
        if (noise.length >= 5 && word.startsWith(noise.slice(0, 5))) return true;
    }
    return false;
}

function tokens(title) {
    return new Set(normalizeTitle(title).split(' ').filter(Boolean));
}

// Пересечение по словам: устойчивее к «премьера … в «Авроре»», чем сходство строк.
export function titleSimilarity(a, b) {
    const left = tokens(a);
    const right = tokens(b);
    if (!left.size || !right.size) return 0;
    let shared = 0;
    for (const word of left) if (right.has(word)) shared += 1;
    const jaccard = shared / (left.size + right.size - shared);
    const containment = shared / Math.min(left.size, right.size);
    return Math.max(jaccard, containment * 0.95);
}

function dayOf(event) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(event.start));
}

// Насколько хороша карточка: используем при выборе, кого оставить.
function quality(event) {
    let score = 0;
    if (event.address) score += 2;
    if (event.priceMin != null) score += 1;
    if (event.image) score += 0.5;
    if (event.booking) score += 0.5;
    if (event.venue) score += 0.5;
    if (event.source === 'Яндекс Афиша' || event.source === 'Timepad') score += 2;
    else if (event.source === 'KudaGo') score += 1;
    else if (/^(VK|Telegram)/.test(String(event.source))) score -= 2;
    return score;
}

// Дубликатом считаем: тот же день + похожее название + (та же площадка или
// у одного из них площадка не указана).
export function isDuplicate(a, b) {
    if (dayOf(a) !== dayOf(b)) return false;
    const sameVenue = a.venue && b.venue && a.venue.trim().toLowerCase() === b.venue.trim().toLowerCase();
    if (a.venue && b.venue && !sameVenue) return false;

    const similarity = titleSimilarity(a.title, b.title);
    // Один источник перечисляет сеансы одного события (12:00, 12:30, 13:00) —
    // это дубли для страницы и выпуска. Совпавшие названия склеиваем смело.
    if (a.source === b.source) return similarity >= 0.9;
    // Разные источники называют по-разному — порог мягче.
    return similarity >= 0.72;
}

// Оставляет одну карточку на событие, добирая недостающие поля из дублей.
export function dedupeEvents(events) {
    const kept = [];
    let merged = 0;

    for (const event of events) {
        const twin = kept.find(candidate => isDuplicate(candidate, event));
        if (!twin) { kept.push({ ...event }); continue; }

        merged += 1;
        const [winner, loser] = quality(event) > quality(twin) ? [event, twin] : [twin, event];
        // Показываем самый ранний сеанс из склеенных.
        if (new Date(loser.start) < new Date(winner.start)) winner.start = loser.start;
        for (const field of ['address', 'venue', 'priceMin', 'priceMax', 'image', 'booking', 'finish', 'summary']) {
            const value = winner[field] ?? loser[field];
            if (value != null) winner[field] = value;
        }
        if (!winner.free && loser.free && winner.priceMin == null) winner.free = true;
        const index = kept.indexOf(twin);
        kept[index] = { ...winner, mergedFrom: [...(twin.mergedFrom || []), loser.source] };
    }

    // Второй проход: одна выставка приходит отдельными записями на каждый день.
    // Склеиваем в одну карточку с диапазоном дат.
    const collapsed = [];
    for (const event of kept) {
        const twin = collapsed.find(candidate => isSameOngoing(candidate, event));
        if (!twin) { collapsed.push({ ...event }); continue; }
        merged += 1;
        const [winner, loser] = quality(event) > quality(twin) ? [event, twin] : [twin, event];
        const starts = [winner.start, loser.start].filter(Boolean).sort();
        const finishes = [winner.finish, loser.finish].filter(Boolean).sort();
        winner.start = starts[0];
        if (finishes.length) winner.finish = finishes[finishes.length - 1];
        for (const field of ['address', 'venue', 'priceMin', 'priceMax', 'image', 'booking', 'summary']) {
            const value = winner[field] ?? loser[field];
            if (value != null) winner[field] = value;
        }
        collapsed[collapsed.indexOf(twin)] = winner;
    }

    return { events: collapsed, merged };
}

// Одно и то же «идёт до» в разные дни: совпадает название и площадка,
// у одного из событий есть дата окончания.
function isSameOngoing(a, b) {
    if (a.category !== b.category) return false;
    if (!a.finish && !b.finish) return false;
    if (a.venue && b.venue && a.venue.trim().toLowerCase() !== b.venue.trim().toLowerCase()) return false;
    return titleSimilarity(a.title, b.title) >= 0.95;
}
