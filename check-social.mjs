// Диагностика соцсетей: что настроено, что доступно из этой сети и что вернёт API.
//   node check-social.mjs
// Ничего не публикует и не меняет — только проверяет.
import { connect } from 'node:net';
import { readFileSync, existsSync } from 'node:fs';
import { fetchText } from './lib/http.mjs';

const VK_VERSION = '5.199';
const results = [];

// --- VK ----------------------------------------------------------------------
async function checkVk() {
    const token = process.env.VK_TOKEN;
    if (!token) {
        results.push(['VK', 'нет токена', 'создайте приложение на dev.vk.com и возьмите сервисный ключ']);
        return;
    }
    try {
        const response = await fetchText(
            `https://api.vk.com/method/groups.getById?group_id=casaspb&access_token=${token}&v=${VK_VERSION}`,
            { gap: 400, timeout: 15000 });
        const payload = JSON.parse(response.text);
        if (payload.error) {
            results.push(['VK', `ошибка ${payload.error.error_code}`, payload.error.error_msg]);
            return;
        }
        const group = payload.response?.groups?.[0] ?? payload.response?.[0];
        results.push(['VK', 'ключ рабочий', group?.name || 'группа найдена']);
    } catch (error) {
        results.push(['VK', 'сеть', error.message]);
        return;
    }

    // Гео-поиск по постам — главная бесплатная замена поисковому API.
    try {
        const search = await fetchText(
            `https://api.vk.com/method/newsfeed.search?q=${encodeURIComponent('афиша')}` +
            `&latitude=59.94&longitude=30.31&count=20&access_token=${token}&v=${VK_VERSION}`,
            { gap: 500, timeout: 20000 });
        const payload = JSON.parse(search.text);
        results.push(payload.error
            ? ['VK newsfeed.search', `ошибка ${payload.error.error_code}`, payload.error.error_msg]
            : ['VK newsfeed.search', `ok, ${payload.response?.items?.length || 0} постов`, 'гео-радиус 30 км']);
    } catch (error) {
        results.push(['VK newsfeed.search', 'сеть', error.message]);
    }
}

// --- Telegram ----------------------------------------------------------------
function tcpCheck(host, port, timeout = 6000) {
    return new Promise(resolve => {
        const socket = connect({ host, port, timeout });
        const done = ok => { socket.destroy(); resolve(ok); };
        socket.once('connect', () => done(true));
        socket.once('timeout', () => done(false));
        socket.once('error', () => done(false));
    });
}

async function checkTelegram() {
    for (const host of ['api.telegram.org', 't.me']) {
        const ok = await tcpCheck(host, 443);
        results.push([`Telegram ${host}`, ok ? 'доступен' : 'TCP-таймаут', ok ? '' : 'нужен прокси/VPN']);
    }

    // Мост отдаёт посты канала без доступа к t.me.
    try {
        const response = await fetchText('https://tg.i-c-a.su/rss/votkuda', { gap: 500, timeout: 15000, retries: 0 });
        if (response.ok) {
            const items = (response.text.match(/<item>/g) || []).length;
            results.push(['Мост tg.i-c-a.su', response.status === 429 ? 'лимит 429' : `ok, ${items} постов`, '']);
        } else {
            results.push(['Мост tg.i-c-a.su', `HTTP ${response.status}`, 'лимит или канал недоступен']);
        }
    } catch (error) {
        results.push(['Мост tg.i-c-a.su', 'ошибка', error.message]);
    }

    if (existsSync('channels.json')) {
        const channels = JSON.parse(readFileSync('channels.json', 'utf8'));
        const enabled = channels.filter(channel => channel.enabled !== false);
        results.push(['channels.json', `${enabled.length} включено`, `всего ${channels.length}`]);
    }
}

await checkVk();
await checkTelegram();

console.table(results.map(([component, status, note]) => ({ компонент: component, статус: status, примечание: note })));

if (!process.env.VK_TOKEN) {
    console.log(`\nVK:  dev.vk.com → Мои приложения → Создать → «Сервисный ключ доступа».
     Ключ работает для wall.get и newsfeed.search (гео-поиск). groups.search — только user-токен.
     Сохранить:  setx VK_TOKEN "<ключ>"`);
}
console.log(`\nTelegram: папки видны только MTProto-сессии (telegram-monitor.py).
     Нужны api_id/api_hash с my.telegram.org и рабочий маршрут (SOCKS5/MTProxy).`);
