const body = JSON.stringify({ query: { searchType: 'SEARCH_TYPE_RU', queryText: 'афиша спб' }, folderId: 'test' });
for (const [name, url, headers] of [
  ['yandex api-key', 'https://searchapi.api.cloud.yandex.net/v2/web/search', { 'Content-Type': 'application/json', Authorization: 'Api-Key dummy' }],
  ['yandex iam', 'https://searchapi.api.cloud.yandex.net/v2/web/search', { 'Content-Type': 'application/json', Authorization: 'Bearer dummy' }],
]) {
  try {
    const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000) });
    console.log(name, r.status, (await r.text()).slice(0, 180));
  } catch (e) { console.log(name, 'FAIL', e.cause?.code || e.message); }
}
