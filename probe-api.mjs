const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0';
const targets = {
  'telegram bot api': 'https://api.telegram.org/bot123:abc/getMe',
  'telegram web': 'https://web.telegram.org/',
  'vk api': 'https://api.vk.com/method/groups.search?q=афиша&city_id=2&v=5.199',
  'yandex xml': 'https://xml.yandex.ru/',
  'yandex search api': 'https://searchapi.api.cloud.yandex.ru/v2/web/search',
  'google cse': 'https://www.googleapis.com/customsearch/v1?q=test',
  'brave': 'https://api.search.brave.com/res/v1/web/search?q=test',
  'serpapi': 'https://serpapi.com/search?q=test',
  'tavily': 'https://api.tavily.com/search',
  'exa': 'https://api.exa.ai/search',
  'duckduckgo html': 'https://html.duckduckgo.com/html/?q=test',
  'bing api': 'https://api.bing.microsoft.com/v7.0/search?q=test',
  'searx public': 'https://searx.be/search?q=test&format=json',
  'newsapi': 'https://newsapi.org/v2/top-headlines?country=ru',
  'gnews': 'https://gnews.io/api/v4/search?q=test',
  'newsdata': 'https://newsdata.io/api/1/news?q=test',
  'mediastack': 'https://api.mediastack.com/v1/news?q=test',
};
for (const [name, url] of Object.entries(targets)) {
  const started = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json,text/html' }, signal: AbortSignal.timeout(12000), redirect: 'manual' });
    const text = await r.text();
    console.log(`${name}: HTTP ${r.status} (${Date.now()-started}ms) ${text.slice(0,90).replace(/\s+/g,' ')}`);
  } catch (e) { console.log(`${name}: FAIL ${e.cause?.code || e.name} (${Date.now()-started}ms)`); }
}
