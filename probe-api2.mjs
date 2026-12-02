const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0';
async function show(name, url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(15000) });
    const t = await r.text();
    console.log('==', name, r.status, t.length);
    console.log(t.slice(0, 700).replace(/\s+/g, ' '));
  } catch (e) { console.log('==', name, 'FAIL', e.cause?.code || e.message); }
}
await show('serpapi real', 'https://serpapi.com/search.json?engine=google&q=афиша+спб&num=3');
await show('yandex cloud net', 'https://searchapi.api.cloud.yandex.net/v2/web/search');
await show('ddg lite', 'https://lite.duckduckgo.com/lite/?q=афиша+спб');
