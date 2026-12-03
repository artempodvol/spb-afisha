// Профиль вкусов и обучение на лайках/дизлайках.
//
// Три слоя:
//   1. profile.json       — базовые настройки (в репозитории)
//   2. profile.local.json — личные правки (в .gitignore, перекрывают базовые)
//   3. feedback в SQLite  — лайки и дизлайки конкретных событий
//
// Вкусы меняются со временем, поэтому модель двухмасштабная:
//   быстрая  — половина веса за 7 дней  (что нравится сейчас)
//   медленная — половина веса за 90 дней (что нравится вообще)
// Плюс отдельные счётчики по дню недели, времени суток и месяцу.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { db } from './db.mjs';

const BASE = 'profile.json';
const LOCAL = 'profile.local.json';
const FAST_DAYS = 7;
const SLOW_DAYS = 90;

export function loadProfile() {
    const base = readJson(BASE) || {};
    const local = readJson(LOCAL) || {};
    return merge(base, local);
}

function readJson(path) {
    if (!existsSync(path)) return null;
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function merge(base, extra) {
    if (Array.isArray(base) || Array.isArray(extra)) return extra ?? base;
    if (typeof base !== 'object' || base === null) return extra ?? base;
    const result = { ...base };
    for (const [key, value] of Object.entries(extra || {})) {
        result[key] = value && typeof value === 'object' && !Array.isArray(value)
            ? merge(base[key] ?? {}, value)
            : value;
    }
    return result;
}

export function saveLocal(patch) {
    const current = readJson(LOCAL) || {};
    writeFileSync(LOCAL, JSON.stringify(merge(current, patch), null, 2), 'utf8');
}

// --- обучение ---------------------------------------------------------------

const STOP = new Set(['в', 'на', 'и', 'с', 'по', 'для', 'от', 'до', 'из', 'к', 'о', 'об',
    'премьера', 'концерт', 'спектакль', 'выставка', 'показ', 'вечер', 'фестиваль', 'шоу']);

function tokens(title) {
    return String(title || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter(word => word.length > 3 && !STOP.has(word));
}

// Затухание: свежие оценки весят больше старых. Два масштаба времени.
function decay(createdAt, halfLifeDays) {
    const age = (Date.now() - Date.parse(createdAt)) / 864e5;
    return Math.pow(0.5, age / halfLifeDays);
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function mskParts(iso) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Moscow', weekday: 'short', hour: '2-digit', hour12: false,
        month: '2-digit', year: 'numeric', day: '2-digit',
    }).formatToParts(new Date(iso));
    const get = type => parts.find(part => part.type === type)?.value;
    return { weekday: get('weekday'), hour: Number(get('hour')), month: get('month') };
}

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function timeBucket(hour) {
    if (hour < 12) return 'утро';
    if (hour < 17) return 'день';
    if (hour < 22) return 'вечер';
    return 'ночь';
}

export function learnPreferences(profile = loadProfile()) {
    const model = {
        categories: new Map(),
        venues: new Map(),
        keywords: new Map(),
        weekdays: new Map(),
        dayParts: new Map(),
        months: new Map(),
        likes: 0,
        dislikes: 0,
        recentLikes: 0,
        averagePrice: null,
        averageMinutes: null,
        fastWeight: profile.learned?.fastWeight ?? 0.6,
        slowWeight: profile.learned?.slowWeight ?? 0.4,
    };
    if (profile.learned?.enabled === false) return model;

    // Берём только последнюю оценку по каждому событию: «clear» перекрывает прежнюю.
    const rows = db.prepare(`
        SELECT f.verdict, f.created, e.category, e.venue, e.title, e.price_min, e.start
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        WHERE f.created = (SELECT MAX(f2.created) FROM feedback f2 WHERE f2.event_id = f.event_id)
    `).all();

    let priceSum = 0;
    let priceCount = 0;

    for (const row of rows) {
        const sign = row.verdict === 'up' ? 1 : row.verdict === 'down' ? -1 : 0;
        if (!sign) continue;

        const fast = decay(row.created, FAST_DAYS) * model.fastWeight;
        const slow = decay(row.created, SLOW_DAYS) * model.slowWeight;
        const weight = (fast + slow) * (profile.learned?.weight ?? 1);

        if (sign > 0) {
            model.likes += 1;
            if (Date.now() - Date.parse(row.created) < 14 * 864e5) model.recentLikes += 1;
        } else {
            model.dislikes += 1;
        }

        bump(model.categories, row.category, sign * weight);
        if (row.venue) bump(model.venues, row.venue, sign * weight * 0.6);
        for (const token of new Set(tokens(row.title))) bump(model.keywords, token, sign * weight * 0.25);

        // Когда нам это нравилось: день недели, время суток, месяц.
        const when = mskParts(row.start);
        bump(model.weekdays, String(WEEKDAY_INDEX[when.weekday]), sign * weight);
        bump(model.dayParts, timeBucket(when.hour), sign * weight);
        bump(model.months, when.month, sign * weight * 0.5);

        if (sign > 0 && row.price_min != null) { priceSum += row.price_min; priceCount += 1; }
    }

    // Сжатие: при малой статистике не делаем резких выводов.
    for (const [key, value] of model.categories) model.categories.set(key, shrink(value));
    for (const [key, value] of model.venues) model.venues.set(key, shrink(value, 2));
    for (const [key, value] of model.keywords) model.keywords.set(key, shrink(value, 1.5));
    for (const [key, value] of model.weekdays) model.weekdays.set(key, shrink(value, 2));
    for (const [key, value] of model.dayParts) model.dayParts.set(key, shrink(value, 2));
    for (const [key, value] of model.months) model.months.set(key, shrink(value, 2));

    if (priceCount) model.averagePrice = priceSum / priceCount;
    return model;
}

function bump(map, key, delta) {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + delta);
}

function shrink(value, prior = 1) {
    return clamp(value / (1 + Math.abs(value) / (prior * 2)), -3, 3);
}

// Вклад персонализации в очки события.
export function affinityScore(event, model) {
    const parts = [];
    const add = (name, delta) => { if (Math.abs(delta) > 0.05) parts.push({ name, delta: round(delta) }); };

    add('вкус: категория', model.categories.get(event.category) || 0);
    if (event.venue) add('вкус: площадка', model.venues.get(event.venue) || 0);

    let keywordTotal = 0;
    const matched = [];
    for (const token of new Set(tokens(event.title))) {
        const value = model.keywords.get(token);
        if (value) { keywordTotal += value; matched.push(token); }
    }
    add('вкус: слова', clamp(keywordTotal, -1.5, 1.5));

    // Вкусы меняются: «по вечерам в пятницу» — это тоже предпочтение.
    const when = mskParts(event.start);
    add('вкус: день недели', (model.weekdays.get(String(WEEKDAY_INDEX[when.weekday])) || 0) * 0.5);
    add('вкус: время суток', (model.dayParts.get(timeBucket(when.hour)) || 0) * 0.4);
    add('вкус: месяц', (model.months.get(when.month) || 0) * 0.3);

    return {
        score: parts.reduce((sum, part) => sum + part.delta, 0),
        parts,
        matched,
    };
}

export function modelSummary(model) {
    const top = (map, limit = 5) => [...map.entries()]
        .sort((a, b) => b[1] - a[1]).slice(0, limit)
        .map(([key, value]) => `${key} ${value > 0 ? '+' : ''}${value.toFixed(1)}`);
    return {
        'лайков': model.likes,
        'дизлайков': model.dislikes,
        'свежих лайков': model.recentLikes,
        'категории': top(model.categories),
        'площадки': top(model.venues),
        'слова': top(model.keywords),
        'дни недели': top(model.weekdays, 3),
        'время суток': top(model.dayParts, 3),
        'месяцы': top(model.months, 3),
        'средняя цена лайкнутого': model.averagePrice ? Math.round(model.averagePrice) : null,
    };
}

function round(value) {
    return Math.round(value * 100) / 100;
}
