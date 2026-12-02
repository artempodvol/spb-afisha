// Поисковые API: единый интерфейс и проверка доступности.
//   node search.mjs --check          — что настроено и отвечает
//   node search.mjs "афиша спб"      — выполнить запрос настроенным провайдером
//
// Провайдеры (по убыванию надёжности для РФ):
//   yandex   — Yandex Search API v2, ключ сервисного аккаунта Yandex Cloud
//   serpapi  — SerpAPI (Google/Bing), платно
//   ddg      — DuckDuckGo HTML, бесплатно, но часто отдаёт анти-бот заглушку
import { fetchText } from './lib/http.mjs';
import { decodeEntities, oneLine } from './lib/text.mjs';

const YANDEX_ENDPOINT = 'https://searchapi.api.cloud.yandex.net/v2/web/search';

export async function search(query, { limit = 10 } = {}) {
    if (process.env.YANDEX_SEARCH_API_KEY) return yandex(query, limit);
    if (process.env.SERPAPI_KEY) return serpapi(query, limit);
    return duckduckgo(query, limit);
}

async function yandex(query, limit) {
    const response = await fetchText(YANDEX_ENDPOINT, {
        method: 'POST',
        gap: 1000,
        timeout: 25000,
        headers: {
            Authorization: `Api-Key ${process.env.YANDEX_SEARCH_API_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            query: { searchType: 'SEARCH_TYPE_RU', queryText: query, familyMode: 'FAMILY_MODE_NONE' },
            folderId: process.env.YANDEX_FOLDER_ID,
            page: 0,
        }),
    });
    if (!response.ok) throw new Error(`Yandex Search API: HTTP ${response.status}`);
    const payload = JSON.parse(response.text);
    // v2 отдаёт XML в base64, поэтому разбираем сами
    const xml = payload.rawData ? Buffer.from(payload.rawData, 'base64').toString('utf8') : payload.xml || '';
    const docs = [...xml.matchAll(/<doc[^>]*>([\s\S]*?)<\/doc>/g)].map(match => {
        const block = match[1];
        const pick = tag => decodeEntities((new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(block)?.[1] || '')
            .replace(/<[^>]+>/g, ' '));
        return { title: oneLine(pick('title')), url: pick('url').trim(), snippet: oneLine(pick('passage')) };
    }).filter(item => item.url);
    return docs.slice(0, limit);
}

async function serpapi(query, limit) {
    const url = new URL('https://serpapi.com/search.json');
    url.searchParams.set('engine', 'google');
    url.searchParams.set('q', query);
    url.searchParams.set('num', String(limit));
    url.searchParams.set('api_key', process.env.SERPAPI_KEY);
    const response = await fetchText(url.href, { gap: 1000, timeout: 25000 });
    const payload = JSON.parse(response.text);
    if (payload.error) throw new Error(`SerpAPI: ${payload.error}`);
    return (payload.organic_results || []).map(item => ({
        title: item.title, url: item.link, snippet: item.snippet || '',
    })).slice(0, limit);
}

async function duckduckgo(query, limit) {
    const response = await fetchText('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), {
        gap: 1500, timeout: 20000,
    });
    const results = [...response.text.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
        .map(match => ({ url: decodeEntities(match[1]), title: oneLine(match[2]) }))
        .filter(item => item.url.startsWith('http'));
    if (!results.length) {
        throw new Error('DuckDuckGo не вернул результатов (анти-бот заглушка или разметка изменилась).');
    }
    return results.slice(0, limit);
}

// Проверка окружения: не тратит платные запросы, кроме одного дешёвого.
async function check() {
    const rows = [];
    rows.push({ provider: 'yandex', configured: Boolean(process.env.YANDEX_SEARCH_API_KEY && process.env.YANDEX_FOLDER_ID), note: 'ключ + folderId' });
    rows.push({ provider: 'serpapi', configured: Boolean(process.env.SERPAPI_KEY), note: 'ключ' });
    rows.push({ provider: 'ddg', configured: true, note: 'без ключа' });

    for (const row of rows) {
        if (!row.configured) { row.result = 'нет ключа'; continue; }
        try {
            const started = Date.now();
            const found = await search('афиша Санкт-Петербург', { limit: 2 });
            row.result = `ok, ${found.length} результатов, ${Date.now() - started} мс`;
        } catch (error) {
            row.result = `ошибка: ${error.message}`;
        }
    }
    console.table(rows);
}

if (process.argv[1]?.endsWith('search.mjs')) {
    if (process.argv.includes('--check')) await check();
    else if (process.argv[2]) console.log(JSON.stringify(await search(process.argv.slice(2).join(' ')), null, 2));
    else console.log('Использование: node search.mjs --check | node search.mjs "запрос"');
}
