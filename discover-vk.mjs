// Поиск новых сообществ VK для афиши. Работает на сервисном ключе:
// newsfeed.search находит посты, groups.getById отдаёт город и размер,
// в список попадают только петербургские сообщества.
//   node discover-vk.mjs            — показать кандидатов
//   node discover-vk.mjs --apply    — дописать в vk-groups.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fetchText } from './lib/http.mjs';

const API = 'https://api.vk.com/method/';
const VERSION = '5.199';
const SPB_CITY_ID = 2;
const MIN_MEMBERS = Number(process.env.VK_MIN_MEMBERS || 800);
const MAX_GROUPS = Number(process.env.VK_MAX_GROUPS || 15);

const QUERIES = (process.env.VK_DISCOVER_QUERIES ||
    'афиша спб,концерты петербург,выставки петербург,театр спб,мастер-классы спб,лекции спб,экскурсии спб,танцы спб').split(',');

const CATEGORY_HINTS = [
    [/танц|сальса|бачата|свинг|милонга/i, 'dance'],
    [/мюзикл|оперетт/i, 'musical'],
    [/кино|кинопоказ/i, 'cinema'],
    [/театр|спектакл/i, 'theatre'],
    [/концерт|филармони|джаз/i, 'concert'],
    [/выставк|музе[йя]|галере/i, 'museum'],
    [/лекци|образован|наук/i, 'lecture'],
    [/мастер-класс|керамик|творчеств/i, 'craft'],
    [/экскурси|прогулк/i, 'games'],
    [/спорт|каток|сквош/i, 'active'],
];

const token = process.env.VK_TOKEN;
if (!token) { console.error('Нужен VK_TOKEN (сервисный ключ).'); process.exit(1); }

async function call(method, params) {
    const search = new URLSearchParams({ ...params, access_token: token, v: VERSION });
    const response = await fetchText(`${API}${method}?${search}`, { gap: 400, timeout: 15000 });
    const payload = JSON.parse(response.text);
    if (payload.error) throw new Error(`VK ${method}: ${payload.error.error_code} ${payload.error.error_msg}`);
    return payload.response;
}

// 1. Собираем владельцев постов по разным запросам.
const owners = new Set();
for (const query of QUERIES) {
    try {
        const response = await call('newsfeed.search', { q: query.trim(), count: 100, extended: 1 });
        for (const post of response.items || []) {
            if (post.owner_id < 0) owners.add(Math.abs(post.owner_id));
        }
    } catch (error) {
        console.error(`${query.trim()}: ${error.message}`);
    }
}
console.log(`Найдено сообществ в постах: ${owners.size}`);

// 2. Узнаём город и размер пачками.
const groups = [];
const ids = [...owners];
for (let index = 0; index < ids.length; index += 400) {
    try {
        const response = await call('groups.getById', {
            group_ids: ids.slice(index, index + 400).join(','),
            fields: 'city,members_count,description,status',
        });
        groups.push(...(response.groups || []));
    } catch (error) {
        console.error(`groups.getById: ${error.message}`);
    }
}

// 3. Фильтр: Петербург, живое сообщество, не гигант-помойка.
const candidates = groups
    .filter(group => group.city?.id === SPB_CITY_ID)
    .filter(group => (group.members_count || 0) >= MIN_MEMBERS)
    .filter(group => !group.is_closed)
    // Новостные каналы и районные паблики — не афиша, в стены не идём.
    .filter(group => !/новости|телеканал|газета|\bкп\b|район|происшеств|политик|карел/i.test(group.name))
    .map(group => {
        const text = `${group.name} ${group.description || ''} ${group.status || ''}`;
        return {
            domain: group.screen_name,
            name: group.name,
            members: group.members_count,
            category: CATEGORY_HINTS.find(([pattern]) => pattern.test(text))?.[1] || 'theatre',
        };
    })
    .filter(group => group.domain && /^[a-z0-9_.]+$/i.test(group.domain))
    .sort((a, b) => b.members - a.members)
    .slice(0, MAX_GROUPS);

console.log(`Кандидатов в Петербурге: ${candidates.length}`);
for (const group of candidates) {
    console.log(`  ${String(group.members).padStart(7)}  ${group.category.padEnd(8)} vk.com/${group.domain}  — ${group.name.slice(0, 50)}`);
}

if (!process.argv.includes('--apply')) {
    console.log('\nДописать в vk-groups.json: node discover-vk.mjs --apply');
    process.exit(0);
}

const file = 'vk-groups.json';
const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { groups: [] };
const existing = new Set(config.groups.map(group => group.domain));
let added = 0;
for (const group of candidates) {
    if (existing.has(group.domain)) continue;
    config.groups.push({ domain: group.domain, category: group.category, venue: null, enabled: true, discovered: new Date().toISOString() });
    added += 1;
}
writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');
console.log(`Добавлено сообществ: ${added}. Всего в списке: ${config.groups.length}`);
