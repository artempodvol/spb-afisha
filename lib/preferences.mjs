// Профиль вкусов и обучение на лайках/дизлайках.
//
// Три слоя:
//   1. profile.json      — базовые настройки (в репозитории, значения по умолчанию)
//   2. profile.local.json — личные правки (в .gitignore, перекрывают базовые)
//   3. feedback в SQLite  — лайки и дизлайки конкретных событий
//
// Модель простая и объяснимая: затухающая статистика по категориям, площадкам
// и словам в названиях. Никаких «нейросетей» — предсказуемость важнее.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { db } from './db.mjs';

const BASE = 'profile.json';
const LOCAL = 'profile.local.json';
const DECAY_DAYS = 45;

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

// Затухание: свежие оценки весят больше старых.
function decay(createdAt) {
    const age = (Date.now() - Date.parse(createdAt)) / 864e5;
    return Math.pow(0.5, age / DECAY_DAYS);
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function learnPreferences(profile = loadProfile()) {
    const model = {
        categories: new Map(),
        venues: new Map(),
        keywords: new Map(),
        likes: 0,
        dislikes: 0,
        averagePrice: null,
        averageMinutes: null,
    };
    if (profile.learned?.enabled === false) return model;

    // Берём только последнюю оценку по каждому событию: «clear» перекрывает прежнюю.
    const rows = db.prepare(`
        SELECT f.verdict, f.created, e.category, e.venue, e.title, e.price_min
        FROM feedback f
        JOIN events e ON e.id = f.event_id
        WHERE f.created = (SELECT MAX(f2.created) FROM feedback f2 WHERE f2.event_id = f.event_id)
    `).all();

    let priceSum = 0;
    let priceCount = 0;
    for (const row of rows) {
        const weight = decay(row.created) * (profile.learned?.weight ?? 1);
        const sign = row.verdict === 'up' ? 1 : row.verdict === 'down' ? -1 : 0;
        if (!sign) continue;

        if (sign > 0) model.likes += 1; else model.dislikes += 1;
        bump(model.categories, row.category, sign * weight);
        if (row.venue) bump(model.venues, row.venue, sign * weight * 0.6);
        for (const token of new Set(tokens(row.title))) bump(model.keywords, token, sign * weight * 0.25);

        if (sign > 0 && row.price_min != null) { priceSum += row.price_min; priceCount += 1; }
    }

    // Сжатие: при малом числе оценок не делаем резких выводов.
    for (const [key, value] of model.categories) model.categories.set(key, shrink(value));
    for (const [key, value] of model.venues) model.venues.set(key, shrink(value, 2));
    for (const [key, value] of model.keywords) model.keywords.set(key, shrink(value, 1.5));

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

    const category = model.categories.get(event.category) || 0;
    add('вкус: категория', category);

    const venue = event.venue ? model.venues.get(event.venue) || 0 : 0;
    add('вкус: площадка', venue);

    let keywordTotal = 0;
    const matched = [];
    for (const token of new Set(tokens(event.title))) {
        const value = model.keywords.get(token);
        if (value) { keywordTotal += value; matched.push(token); }
    }
    add('вкус: слова', clamp(keywordTotal, -1.5, 1.5));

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
        'категории': top(model.categories),
        'площадки': top(model.venues),
        'слова': top(model.keywords),
        'средняя цена лайкнутого': model.averagePrice ? Math.round(model.averagePrice) : null,
    };
}

function round(value) {
    return Math.round(value * 100) / 100;
}
