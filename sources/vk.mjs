// VK через официальный API. Проверено по документации:
//   wall.get        — можно сервисным ключом (публичные сообщества)
//   newsfeed.search — можно сервисным ключом, есть geo (широта/долгота) и время
//   groups.search   — только пользовательский ключ
// Сервисный ключ создаётся в настройках приложения VK без логина пользователя.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { eventFromPost } from '../lib/postevent.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GROUPS_FILE = fileURLToPath(new URL('../vk-groups.json', import.meta.url));
const API = 'https://api.vk.com/method/';
const VERSION = '5.199';
// Центр Петербурга и радиус 30 км: ищем посты сообществ по геометке.
const SPB = { lat: 59.94, lon: 30.31, radius: 30 };

export async function collect() {
    const token = process.env.VK_TOKEN;
    if (!token) return [];
    const events = [];

    // 1. Курируемый список сообществ: их стены.
    if (existsSync(GROUPS_FILE)) {
        const groups = JSON.parse(readFileSync(GROUPS_FILE, 'utf8')).filter(item => item.enabled !== false);
        for (const group of groups) {
            try {
                const response = await call('wall.get', {
                    domain: group.domain, count: 30, filter: 'owner',
                }, token);
                for (const post of response.items || []) {
                    const event = postToEvent(post, {
                        source: `VK ${group.domain}`, category: group.category,
                        venue: group.venue, url: `https://vk.com/wall${post.owner_id}_${post.id}`,
                    });
                    if (event) events.push(event);
                }
            } catch {
                // одна стена не отдалась — остальные важнее
            }
        }
    }

    // 2. Поиск по постам с геометкой Петербурга: находит сообщества, которых нет в списке.
    for (const query of (process.env.VK_QUERIES || 'афиша,концерт,выставка,мастер-класс,спектакль').split(',')) {
        try {
            const response = await call('newsfeed.search', {
                q: query.trim(), count: 50, extended: 1,
                latitude: SPB.lat, longitude: SPB.lon,
                start_time: Math.floor(Date.now() / 1000) - 7 * 86400,
            }, token);
            const groups = new Map((response.groups || []).map(group => [group.id, group]));
            for (const post of response.items || []) {
                const owner = groups.get(Math.abs(post.owner_id));
                const event = postToEvent(post, {
                    source: `VK ${owner?.screen_name || post.owner_id}`,
                    category: 'theatre', venue: owner?.name,
                    url: `https://vk.com/wall${post.owner_id}_${post.id}`,
                });
                if (event) events.push(event);
            }
        } catch {
            // запрос не прошёл — идём дальше
        }
    }
    return events;
}

function postToEvent(post, meta) {
    if (!post?.text) return null;
    const event = eventFromPost(post.text, meta);
    if (event && post.date) {
        // Дата публикации помогает отсечь старые записи.
        if (post.date * 1000 < Date.now() - 10 * 864e5) return null;
    }
    return event;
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
