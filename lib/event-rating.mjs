// Оценка события для пары: 0–10 по пяти критериям.
// Понимает оба представления: site-строку (price_min/is_free) и normalizeEvent
// (priceMin/free). Ничего не предполагает: нет билетов — нет баллов за билеты,
// нет маршрута — нет баллов за дорогу. Акция учитывается только явными полями.

const CATEGORY_LABELS_TO_KEY = {
    'танцы': 'dance', 'мюзикл': 'musical', 'кино': 'cinema', 'театр': 'theatre',
    'живая музыка': 'concert', 'активный отдых': 'active', 'мастер-класс': 'craft',
    'лекция': 'lecture', 'выставка': 'museum', 'еда': 'food', 'игры': 'games',
};

// Вкусы пары: танцы и мюзиклы — любимое, дальше по убыванию.
const INTEREST = {
    dance: 1.0, musical: 1.0, cinema: 0.8, theatre: 0.75, concert: 0.75,
    museum: 0.55, craft: 0.5, active: 0.45, games: 0.45, food: 0.4, lecture: 0.35,
};

const SOURCE_TRUST = [
    [/^Яндекс Афиша$/, 0.25],
    [/^Timepad$/, 0.25],
    [/^Театр музыкальной комедии$/, 0.25],
    [/^Аврора$/, 0.25],
    [/^Casa Latina$/, 0.25],
    [/^АРТМУЗА$/, 0.2],
    [/^KudaGo$/, 0.12],
    [/^Kassir(?:\.ru)?$/i, 0.25],
    [/^(VK|Telegram)/, 0],
];

const MAX = { interests: 3, budget: 2, completeness: 2, timing: 2, promo: 1 };

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = value => Math.round(value * 100) / 100;

function pick(source, ...keys) {
    for (const key of keys) {
        if (source[key] !== undefined && source[key] !== null) return source[key];
    }
    return undefined;
}

function categoryOf(event) {
    const direct = String(pick(event, 'category') || '').toLowerCase();
    if (INTEREST[direct] !== undefined) return direct;
    const label = String(pick(event, 'categoryLabel', 'category_label') || '').toLowerCase();
    return CATEGORY_LABELS_TO_KEY[label] || 'theatre';
}

function priceOf(event) {
    const free = Boolean(pick(event, 'free', 'is_free', 'isFree'));
    if (free) return { free: true, forTwo: 0 };
    const min = Number(pick(event, 'priceMin', 'price_min'));
    const max = Number(pick(event, 'priceMax', 'price_max'));
    const perTicket = Number.isFinite(min) ? min : (Number.isFinite(max) ? max : null);
    if (perTicket == null) return { free: false, forTwo: null };
    return { free: false, forTwo: Math.max(0, Math.round(perTicket * 2)) };
}

// Дата: ISO-строка, Date или timestamp. Понедельник = 1, воскресенье = 7.
function startOf(event) {
    const raw = pick(event, 'start', 'startDate', 'date');
    if (raw == null) return null;
    const date = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Moscow', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date);
    const get = type => parts.find(part => part.type === type)?.value;
    const weekday = get('weekday');
    const minutes = Number(get('hour')) * 60 + Number(get('minute'));
    return { date, weekday, minutes, weekend: weekday === 'Sat' || weekday === 'Sun' };
}

// Явные признаки акции. Текст вроде «скидка» сам по себе не считается.
function promoOf(event) {
    const promo = pick(event, 'promo');
    const discount = Number(pick(event, 'discountPercent', 'discount_percent'));
    const oldPrice = Number(pick(event, 'oldPrice', 'old_price'));
    const price = Number(pick(event, 'priceMin', 'price_min'));
    const explicit = (promo === true || (promo && typeof promo === 'object'))
        || (Number.isFinite(discount) && discount > 0)
        || (Number.isFinite(oldPrice) && Number.isFinite(price) && oldPrice > price && price > 0);
    if (!explicit) return { points: 0, note: 'акция не подтверждена' };

    const percent = Number.isFinite(discount) && discount > 0
        ? discount
        : (Number.isFinite(oldPrice) && oldPrice > 0 && Number.isFinite(price)
            ? Math.round((1 - price / oldPrice) * 100) : null);
    const points = percent == null ? 0.4 : clamp(percent / 100, 0.2, 1);
    return { points: round(points), note: percent == null ? 'акция подтверждена' : `скидка ${percent}%` };
}

export function rateEvent(event) {
    if (!event || typeof event !== 'object') {
        return {
            score: 0,
            criteria: {
                interests: { points: 0, max: MAX.interests, note: 'нет события' },
                budget: { points: 0, max: MAX.budget, note: 'нет события' },
                completeness: { points: 0, max: MAX.completeness, note: 'нет события' },
                timing: { points: 0, max: MAX.timing, note: 'нет события' },
                promo: { points: 0, max: MAX.promo, note: 'нет события' },
            },
        };
    }

    // 1. Интересы пары.
    const category = categoryOf(event);
    const interests = round((INTEREST[category] ?? 0.3) * MAX.interests);

    // 2. Бюджет на двоих (цены в источниках — за одного).
    const price = priceOf(event);
    let budget;
    if (price.free) budget = 2;
    else if (price.forTwo == null) budget = 1; // цена неизвестна — нейтрально, не выдумываем
    else if (price.forTwo <= 2000) budget = 2;
    else if (price.forTwo <= 3000) budget = 1.2;
    else budget = 0.3;
    const budgetNote = price.free ? 'бесплатно'
        : price.forTwo == null ? 'цена не указана'
            : `${price.forTwo} ₽ на двоих`;

    // 3. Полнота карточки и качество источника.
    const source = String(pick(event, 'source') || '');
    const trust = SOURCE_TRUST.find(([pattern]) => pattern.test(source))?.[1] ?? 0.1;
    const hasAddress = Boolean(pick(event, 'address'));
    const hasVenue = Boolean(pick(event, 'venue'));
    const hasUrl = Boolean(pick(event, 'url'));
    const hasSummary = String(pick(event, 'summary') || '').trim().length >= 80;
    const hasImage = Boolean(pick(event, 'image'));
    const completeness = round(clamp(
        (hasAddress ? 0.5 : 0) + (hasVenue ? 0.4 : 0) + (hasUrl ? 0.4 : 0)
        + (hasSummary ? 0.35 : 0) + (hasImage ? 0.25 : 0) + trust,
        0, MAX.completeness,
    ));

    // 4. Удобство сеанса: выходные с 11:00, будни с 18:00; «сейчас» — плюс.
    const start = startOf(event);
    let timing;
    if (!start) timing = 0.5;
    else if (pick(event, 'openNow', 'open_now')) timing = 1.9;
    else if (start.weekend) timing = start.minutes >= 11 * 60 ? 1.6 : 0.7;
    else timing = start.minutes >= 18 * 60 ? 1.6 : 0.5;
    const timingNote = !start ? 'время не указано'
        : pick(event, 'openNow', 'open_now') ? 'открыто сейчас'
            : start.weekend ? 'выходной' : 'будний день';

    // 5. Акция — только по явным полям.
    const promo = promoOf(event);

    const criteria = {
        interests: { points: interests, max: MAX.interests, note: category },
        budget: { points: budget, max: MAX.budget, note: budgetNote },
        completeness: {
            points: completeness, max: MAX.completeness,
            note: [hasAddress && 'адрес', hasVenue && 'площадка', hasUrl && 'ссылка',
                hasSummary && 'описание', hasImage && 'фото', source && `источник ${source}`]
                .filter(Boolean).join(', ') || 'нет данных',
        },
        timing: { points: timing, max: MAX.timing, note: timingNote },
        promo: { points: promo.points, max: MAX.promo, note: promo.note },
    };

    const raw = Object.values(criteria).reduce((sum, item) => sum + item.points, 0);
    return { score: round(clamp(raw, 0, 10)), criteria };
}
