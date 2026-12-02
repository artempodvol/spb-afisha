// VK через официальный API. Проверено на живом сервисном ключе:
//   wall.get        — стены сообществ (сервисный ключ)
//   newsfeed.search — поиск постов (сервисный ключ), но гео-фильтр не работает:
//                     latitude/longitude игнорируются, приходят другие города.
//   groups.getById  — пакетно, с fields=city: так и отбираем петербургские.
// groups.search требует пользовательский ключ и здесь не используется.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { eventFromPost } from '../lib/postevent.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GROUPS_FILE = fileURLToPath(new URL('../vk-groups.json', import.meta.url));
const API = 'https://api.vk.com/method/';
const VERSION = '5.199';
const SPB_CITY_ID = 2;
const MAX_EVENTS = Number(process.env.VK_MAX_EVENTS || 40);
const MAX_SEARCH_POSTS = Number(process.env.VK_SEARCH_POSTS || 200);

export async function collect() {
    const token = process.env.VK_TOKEN;
    if (!token) return [];
    const events = [];

    // 1. Курируемые сообщества: их стены читаются надёжнее всего.
    if (existsSync(GROUPS_FILE)) {
        const config = JSON.parse(readFileSync(GROUPS_FILE, 'utf8'));
        const groups = (config.groups || config).filter(item => item.enabled !== false);
        for (const group of groups) {
            try {
                const response = await call('wall.get', {
                    domain: group.domain, count: 30, filter: 'owner',
                }, token);
                for (const post of response.items || []) {
                    const event = postToEvent(post, {
                        source: `VK ${group.domain}`,
                        category: group.category,
                        venue: group.venue || null,
                        url: `https://vk.com/wall${post.owner_id}_${post.id}`,
                    });
                    if (event) events.push(event);
                }
            } catch {
                // одна стена не отдалась — остальные важнее
            }
        }
    }

    // 2. Поиск по постам. Гео-фильтр VK не соблюдает, поэтому сначала собираем
    //    уникальные сообщества, потом одним запросом узнаём их города.
    const posts = new Map();
    for (const query of (process.env.VK_QUERIES || 'афиша спб,концерт петербург,выставка спб,мастер-класс спб,спектакль спб').split(',')) {
        try {
            const response = await call('newsfeed.search', {
                q: query.trim(), count: 100, extended: 1,
                start_time: Math.floor((Date.now() - 7 * 864e5) / 1000),
            }, token);
            for (const post of response.items || []) {
                if (post.text) posts.set(`${post.owner_id}_${post.id}`, post);
            }
            if (posts.size >= MAX_SEARCH_POSTS) break;
        } catch {
            // запрос не прошёл — идём дальше
        }
    }

    const ownerIds = [...new Set([...posts.values()].map(post => Math.abs(post.owner_id)))];
    const cities = new Map();
    for (let index = 0; index < ownerIds.length; index += 400) {
        const batch = ownerIds.slice(index, index + 400);
        try {
            const response = await call('groups.getById', {
                group_ids: batch.join(','), fields: 'city',
            }, token);
            for (const group of response.groups || []) cities.set(group.id, group.city?.id ?? null);
        } catch {
            // город не узнали — такие посты отфильтрует проверка текста
        }
    }

    for (const post of posts.values()) {
        const cityId = cities.get(Math.abs(post.owner_id));
        const looksLocal = /петербург|спб|питер|петергоф|кронштадт/i.test(post.text);
        if (cityId != null && cityId !== SPB_CITY_ID) continue;
        if (cityId == null && !looksLocal) continue;
        const event = postToEvent(post, {
            source: 'VK', category: undefined, venue: null,
            url: `https://vk.com/wall${post.owner_id}_${post.id}`,
        });
        if (event) events.push(event);
    }

    const unique = new Map();
    for (const event of events) {
        const key = (event.title || '').toLowerCase().slice(0, 70);
        if (!unique.has(key)) unique.set(key, event);
    }
    return [...unique.values()].slice(0, MAX_EVENTS);
}

// Пост из VK — это не карточка события, а текст. Половина постов — маркетинг
// («продолжаем знакомить с постановщиками»), поэтому требуем признаки сеанса:
// время + (адрес или запись/билеты). Без этого в выпуск лезет мусор.
function postToEvent(post, meta) {
    if (!post?.text) return null;
    if (post.date && post.date * 1000 < Date.now() - 21 * 864e5) return null;

    const text = post.text;
    const hasTime = /\b([01]?\d|2[0-3]):[0-5]\d\b/.test(text);
    const hasPlace = /(ул\.|наб\.|просп\.|пр-т|пер\.|пл\.|шоссе|бул\.)/i.test(text);
    const hasBooking = /билет|регистрац|вход|запис|бронь|приобрест/i.test(text);
    if (!hasTime || !(hasPlace || hasBooking)) return null;
    if (/^(афиша недели|расписание|дайджест|подборка)/i.test(text.trim())) return null;

    const event = eventFromPost(text, meta);
    if (!event) return null;
    event.title = cleanVkText(event.title);
    if (!event.title || event.title.length < 12) return null;
    // «12 декабря (сб) 2026 г» — это не название события
    if (/^\d{1,2}\s+[а-яё]+(\s*\([^)]*\))?\s*\d{0,4}\s*(г\.?)?$/i.test(event.title)) return null;
    // Без адреса и без цены пост VK — это анонс «чего-то где-то». В выпуск такое нельзя.
    if (!event.address && event.priceMin == null) return null;
    if (meta.url) event.url = meta.url;
    return event;
}

function cleanVkText(value) {
    return oneLine(String(value)
        .replace(/\[club\d+\|([^\]]+)\]/g, '$1')
        .replace(/\[id\d+\|([^\]]+)\]/g, '$1')
        .replace(/\bclub\d+\|/gi, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/#[\wёЁ]+/g, ' ')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/gu, ' ')
        .replace(/^[^\p{L}\p{N}«"]+/u, ' '))
        .slice(0, 120)
        .trim();
}

async function call(method, params, token) {
    const search = new URLSearchParams({ ...params, access_token: token, v: VERSION });
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) search.delete(key);
    }
    const response = await fetchText(`${API}${method}?${search}`, { gap: 400, timeout: 15000 });
    const payload = JSON.parse(response.text);
    if (payload.error) {
        throw new Error(`VK ${method}: ${payload.error.error_code} ${payload.error.error_msg}`);
    }
    return payload.response;
}
