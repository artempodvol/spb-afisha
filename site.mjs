// Статическая афиша для GitHub Pages: всё, что собрали, по датам.
//   node site.mjs → docs/index.html + docs/events.json
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { db } from './lib/db.mjs';
import { CATEGORY_LABELS } from './lib/candidate.mjs';
import { dedupeEvents } from './lib/dedupe.mjs';
import { isLowQuality, isBare, isOutOfCity } from './lib/quality.mjs';
import { rateEvent } from './lib/event-rating.mjs';
import { detectGenres, genreLabel, GENRES } from './lib/genres.mjs';

const SOURCE_LINKS = {
    'Timepad': 'https://spb.timepad.ru/',
    'KudaGo': 'https://kudago.com/spb/',
    'Яндекс Афиша': 'https://afisha.yandex.ru/saint-petersburg',
    'АРТМУЗА': 'https://artmuza.spb.ru/',
    'Kassir.ru': 'https://spb.kassir.ru/',
    'Gorbilet': 'https://gorbilet.com/',
    'Афиша КП': 'https://www.kp.ru/afisha/spb/',
    'Аврора': 'https://avrora.spb.ru/',
    'Casa Latina': 'https://casalatindance.com/',
    'Театр музыкальной комедии': 'https://muzcomedy.ru/',
};

const now = new Date();
const from = new Date(now.getTime() - 12 * 3600e3).toISOString();
const to = new Date(now.getTime() + 30 * 864e5).toISOString();
// Профиль вкусов попадает в страницу, чтобы ползунки стартовали с текущих настроек.
const profile = JSON.parse(readFileSync('profile.json', 'utf8'));

const rows = db.prepare(`SELECT * FROM events WHERE start >= ? AND start <= ?
    ORDER BY start`).all(from, to);
const fresh = rows.map(row => ({
    id: row.id,
    title: row.title,
    category: row.category,
    categoryLabel: CATEGORY_LABELS[row.category] || row.category,
    venue: row.venue,
    address: row.address ? row.address.replace(/^Санкт-Петербург,\s*/i, '') : null,
    start: row.start,
    finish: row.finish,
    priceMin: row.price_min,
    priceMax: row.price_max,
    free: Boolean(row.is_free),
    url: row.url,
    booking: row.booking,
    source: row.source,
    image: row.image,
    summary: row.summary,
    tags: JSON.parse(row.tags || '[]').filter(tag => tag !== 'сейчас' && !/^идёт до/.test(tag)),
    openNow: JSON.parse(row.tags || '[]').includes('сейчас'),
    checked: row.checked,
}));

// Если сбор в этот раз ничего не дал (чужая сеть, блокировка площадки),
// страница не должна опустеть: подмешиваем прошлый снимок. Но когда свежих
// событий достаточно, показываем только их — иначе страница копит снятые.
const merged = fresh.length >= 20 ? fresh : mergeWithPrevious(fresh, from, to);
const clean = merged.filter(event => !isLowQuality(event) && !isBare(event) && !isOutOfCity(event));
const { events, merged: duplicates } = dedupeEvents(clean);
for (const event of events) {
    event.rating = rateEvent(event);
    event.genres = event.category === 'concert' ? detectGenres(event) : [];
}
if (duplicates) console.log(`Дублей склеено: ${duplicates}`);
if (fresh.length < 20) console.log(`Свежих событий мало (${fresh.length}) — подмешиваю прошлый снимок.`);

function mergeWithPrevious(current, fromIso, toIso) {
    const file = join('docs', 'events.json');
    if (!existsSync(file)) return current;
    try {
        const previous = JSON.parse(readFileSync(file, 'utf8')).events || [];
        const byId = new Map(previous.map(event => [event.id, event]));
        for (const event of current) byId.set(event.id, event);
        return [...byId.values()]
            .filter(event => event.start >= fromIso && event.start <= toIso)
            // 5–20 ₽ в разметке — заглушка, а не билет; такие суммы не показываем
            .filter(event => event.free || event.priceMin == null || event.priceMin >= 30)
            .sort((a, b) => a.start.localeCompare(b.start));
    } catch {
        return current;
    }
}

mkdirSync('docs', { recursive: true });
writeFileSync(join('docs', 'events.json'), JSON.stringify({ generated: now.toISOString(), events }, null, 1), 'utf8');
writeFileSync(join('docs', 'index.html'), page(events), 'utf8');
writeFileSync(join('docs', 'sources.html'), sourcesPage(events), 'utf8');
console.log(`docs/index.html: ${events.length} событий`);

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function sourceLink(name) {
    if (SOURCE_LINKS[name]) return SOURCE_LINKS[name];
    if (name.startsWith('Telegram @')) {
        const slug = name.slice('Telegram @'.length);
        return /^[A-Za-z0-9_]+$/.test(slug) ? 'https://t.me/' + slug : null;
    }
    if (name.startsWith('VK ')) {
        const slug = name.slice(3);
        return /^[A-Za-z0-9_.]+$/.test(slug) ? 'https://vk.com/' + slug : null;
    }
    if (name === 'VK') return 'https://vk.com/';
    return null;
}

function sourcesPage(list) {
    const bySource = new Map();
    for (const event of list || []) {
        const entry = bySource.get(event.source) || { source: event.source, count: 0, checked: null };
        entry.count += 1;
        if (event.checked && (!entry.checked || event.checked > entry.checked)) entry.checked = event.checked;
        bySource.set(event.source, entry);
    }
    const rows = [...bySource.values()].sort((a, b) => b.count - a.count);
    let registry = [];
    try {
        registry = JSON.parse(readFileSync('sources/registry.json', 'utf8')).sources || [];
    } catch (error) { registry = []; }
    const verified = registry.filter(item => item.enabled)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ru'));

    const fmtChecked = iso => {
        if (!iso) return '—';
        const date = new Date(iso);
        return Number.isNaN(date.getTime()) ? '—'
            : new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short' }).format(date);
    };

    const rowsHtml = rows.map(row => {
        const link = sourceLink(row.source);
        const name = link
            ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.source)}</a>`
            : escapeHtml(row.source);
        return `<tr><td>${name}</td><td class="num">${row.count}</td><td class="num muted">${fmtChecked(row.checked)}</td></tr>`;
    }).join('');

    const verifiedHtml = verified.map(item => {
        const category = CATEGORY_LABELS[item.category] || item.category || 'события';
        const date = item.verifiedAt
            ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(new Date(item.verifiedAt))
            : '';
        return `<li><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.name)}</a>
            <span class="badge">${escapeHtml(category)}</span>
            ${date ? `<span class="muted small">проверено ${escapeHtml(date)}</span>` : ''}</li>`;
    }).join('');

    return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Источники · Афиша Петербурга</title>
<meta name="description" content="Из каких источников собирается афиша Петербурга: площадки, сообщества и проверенные официальные сайты.">
<style>
  :root { color-scheme:light; --bg:#FAFAFA; --card:#fff; --ink:#1A1A1A; --muted:#6B7280; --line:#E5E7EB; --accent:#2D5A3D; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.6 "Inter",-apple-system,"Segoe UI",sans-serif; }
  header { position:sticky; top:0; background:rgba(250,250,250,.92); backdrop-filter:blur(10px);
           border-bottom:1px solid var(--line); padding:14px 28px; display:flex; align-items:center; gap:16px; }
  header .logo { font:700 20px/1.2 "Inter",sans-serif; color:var(--ink); text-decoration:none; }
  header nav { margin-left:auto; display:flex; gap:16px; font-size:14px; }
  header nav a { color:var(--muted); text-decoration:none; }
  header nav a:hover { color:var(--ink); }
  main { max-width:880px; margin:0 auto; padding:40px 28px 64px; }
  h1 { font:700 40px/1.1 "Inter",sans-serif; letter-spacing:-.03em; margin:0 0 10px; }
  .lead { color:var(--muted); margin:0 0 32px; }
  h2 { font:600 20px/1.3 "Inter",sans-serif; margin:36px 0 12px; }
  section { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:8px 20px 16px; }
  table { width:100%; border-collapse:collapse; }
  th, td { text-align:left; padding:10px 0; border-bottom:1px solid var(--line); font-size:14px; }
  tr:last-child td { border-bottom:0; }
  th { color:var(--muted); font-weight:500; font-size:13px; }
  .num { text-align:right; font-variant-numeric:tabular-nums; }
  .muted { color:var(--muted); }
  .small { font-size:12px; }
  ul { list-style:none; margin:0; padding:0; }
  li { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:10px 0; border-bottom:1px solid var(--line); font-size:14px; }
  li:last-child { border-bottom:0; }
  section a, td a { color:var(--ink); text-decoration:none; }
  section a:hover, td a:hover { color:var(--accent); text-decoration:underline; }
  li a { color:var(--ink); text-decoration:none; font-weight:500; }
  li a:hover { color:var(--accent); text-decoration:underline; }
  .badge { background:#F3F4F6; color:#4B5563; border-radius:6px; padding:2px 8px; font-size:12px; }
  .section-head { display:flex; align-items:center; gap:12px; }
  .refresh { margin-left:auto; border:1px solid var(--line); background:#fff; color:var(--ink);
             border-radius:9px; padding:7px 14px; font:500 13px "Inter",sans-serif; cursor:pointer;
             transition:background .2s, opacity .2s; }
  .refresh:hover { background:#F3F4F6; }
  .refresh[disabled] { opacity:.55; cursor:progress; }
  .refresh-status { margin:10px 0 0; font-size:13px; color:var(--muted); min-height:18px; }
  .rules { margin:0; padding-left:18px; color:var(--muted); }
  .rules li { display:list-item; border:0; padding:4px 0; }
  footer { color:#9CA3AF; font-size:13px; text-align:center; padding:28px 20px 40px; }
  @media (max-width:640px) { main { padding:24px 16px 48px; } h1 { font-size:30px; } header { padding:12px 16px; } }
</style>
</head>
<body>
<header>
  <a class="logo" href="index.html">Афиша Петербурга</a>
  <nav><a href="index.html">События</a><a href="sources.html" aria-current="page">Источники</a></nav>
</header>
<main>
  <h1>Источники</h1>
  <p class="lead">Афиша собирается автоматически из открытых источников — без языковых моделей
     в ежедневной цепи. Каждое событие ссылается на первоисточник.</p>

  <h2 class="section-head">В ежедневном сборе
    <button type="button" class="refresh" id="refreshSources" aria-label="Обновить перечень источников">↻ Обновить</button>
  </h2>
  <section>
    <table>
      <thead><tr><th>Источник</th><th class="num">Событий</th><th class="num">Проверен</th></tr></thead>
      <tbody id="sourcesBody">${rowsHtml || '<tr><td colspan="3" class="muted">Пока пусто.</td></tr>'}</tbody>
    </table>
    <p class="refresh-status" id="refreshStatus" role="status" aria-live="polite"></p>
  </section>

  <h2>Проверенные официальные площадки</h2>
  <section>
    <ul>${verifiedHtml || '<li class="muted">Список пополняется.</li>'}</ul>
  </section>

  <h2>Как это устроено</h2>
  <section>
    <ul class="rules">
      <li>Сбор запускается каждый день в 08:00 по Москве.</li>
      <li>Цены, адреса и часы берутся только из источника; если данных нет — пишем «цену уточнить по ссылке».</li>
      <li>Личные адреса и координаты в публичную страницу не попадают.</li>
      <li>Источник, который перестал отвечать, не стирает свою афишу — она остаётся до следующей успешной проверки.</li>
    </ul>
  </section>
</main>
<footer>Собрано автоматически · <a href="index.html">вернуться к афише</a></footer>
<script>
const SOURCE_LINKS_CLIENT = ${JSON.stringify(SOURCE_LINKS)};

function escHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"]/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch];
  });
}

function clientSourceLink(name) {
  if (SOURCE_LINKS_CLIENT[name]) return SOURCE_LINKS_CLIENT[name];
  if (name.indexOf('Telegram @') === 0) {
    var slug = name.slice(10);
    return /^[A-Za-z0-9_]+$/.test(slug) ? 'https://t.me/' + slug : null;
  }
  if (name.indexOf('VK ') === 0) {
    var vk = name.slice(3);
    return /^[A-Za-z0-9_.]+$/.test(vk) ? 'https://vk.com/' + vk : null;
  }
  return null;
}

function fmtChecked(iso) {
  if (!iso) return '—';
  var date = new Date(iso);
  if (isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short' }).format(date);
}

async function refreshSources() {
  var button = document.getElementById('refreshSources');
  var status = document.getElementById('refreshStatus');
  button.disabled = true;
  button.textContent = 'Обновляем…';
  status.textContent = 'Запрашиваем свежие данные…';
  try {
    var response = await fetch('events.json?t=' + Date.now(), { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    var data = await response.json();
    var map = new Map();
    (data.events || []).forEach(function (event) {
      var entry = map.get(event.source) || { count: 0, checked: null };
      entry.count += 1;
      if (event.checked && (!entry.checked || event.checked > entry.checked)) entry.checked = event.checked;
      map.set(event.source, entry);
    });
    var rows = Array.from(map.entries()).sort(function (a, b) { return b[1].count - a[1].count; });
    document.getElementById('sourcesBody').innerHTML = rows.map(function (pair) {
      var name = pair[0], info = pair[1];
      var link = clientSourceLink(name);
      var title = link
        ? '<a href="' + escHtml(link) + '" target="_blank" rel="noopener noreferrer">' + escHtml(name) + '</a>'
        : escHtml(name);
      return '<tr><td>' + title + '</td><td class="num">' + info.count +
        '</td><td class="num muted">' + fmtChecked(info.checked) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="muted">Пока пусто.</td></tr>';
    status.textContent = 'Обновлено в ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) +
      ' · источников: ' + rows.length;
  } catch (error) {
    status.textContent = 'Не удалось обновить: ' + error.message + '. Попробуйте ещё раз.';
  } finally {
    button.disabled = false;
    button.textContent = '↻ Обновить';
  }
}

document.getElementById('refreshSources').addEventListener('click', refreshSources);
</script>
</body>
</html>`;
}

function page(items) {
    const data = JSON.stringify(items).replace(/</g, '\\u003c');
    const generated = now.toISOString();
    const ld = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        itemListElement: items.slice(0, 20).map((event, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            item: {
                '@type': 'Event',
                name: event.title,
                startDate: event.start,
                ...(event.finish ? { endDate: event.finish } : {}),
                ...(event.venue ? { location: { '@type': 'Place', name: event.venue, ...(event.address ? { address: event.address } : {}) } } : {}),
                ...(event.url ? { url: event.url } : {}),
            },
        })),
    }).replace(/</g, '\\u003c');
    return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Афиша Петербурга: события на неделю по датам — концерты, театр, выставки, танцы, мастер-классы. Собрано автоматически из открытых источников.">
<meta property="og:title" content="Афиша Петербурга">
<meta property="og:description" content="События города по датам: театр, концерты, выставки, танцы, мастер-классы.">
<meta property="og:type" content="website">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%232e8f7d'/%3E%3Ctext x='50%25' y='58%25' font-size='36' text-anchor='middle' fill='%23f4e9d8' font-family='Segoe UI,Arial'%3EА%3C/text%3E%3C/svg%3E">
<title>Афиша · Санкт-Петербург</title>
<meta property="og:url" content="https://artempodvol.github.io/spb-afisha/">
<meta name="twitter:card" content="summary_large_image">
<style>
  :root { color-scheme:light; --bg:#f7f5ef; --card:#fff; --ink:#16332d; --muted:#52645d; --accent:#176b59; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); overflow-x:hidden;
         font:16px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { padding:28px 20px 12px; width:100%; max-width:1240px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:34px; letter-spacing:-0.02em; }
  .sub { color:var(--muted); font-size:15px; }
  .settings-toggle { margin-top:10px; }
  #settings { background:#edf3ed; border-bottom:1px solid #d5e0d7; }
  .settings-inner { width:100%; max-width:1240px; margin:0 auto; padding:16px 20px 20px; }
  .settings-hint { color:var(--muted); font-size:13px; margin:0 0 14px; }
  .sliders { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:10px 26px; }
  .slider-row { display:flex; align-items:center; gap:8px; font-size:14px; min-width:0; }
  .slider-row span { flex:0 0 96px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .slider-row input[type=range] { flex:1 1 auto; min-width:0; accent-color:var(--accent); }
  .slider-row output { flex:0 0 20px; text-align:right; font-variant-numeric:tabular-nums; }
  .settings-row { display:flex; flex-wrap:wrap; gap:20px; margin-top:16px; font-size:14px; color:var(--muted); }
  .settings-row label { display:flex; align-items:center; gap:10px; }
  .settings-row input[type=range] { width:150px; accent-color:var(--accent); }
  .settings-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:16px; }
  .filters { position:sticky; top:0; z-index:5; background:rgba(247,245,239,.96);
             backdrop-filter:blur(8px); border-bottom:1px solid #d5e0d7; }
  .filters > div { width:100%; min-width:0; max-width:1240px; margin:0 auto; padding:10px 20px; display:flex;
                   gap:8px; overflow-x:auto; scrollbar-width:none; }
  @media (min-width:720px) { .filters > div { flex-wrap:wrap; overflow-x:visible; } }
  .chip { border:1px solid #b9ccc2; background:transparent; color:var(--ink);
          border-radius:999px; padding:7px 13px; font-size:14px; white-space:nowrap; cursor:pointer; }
  .chip[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); color:#fff; }
  input[type=search] { width:100%; margin-top:8px; padding:10px 14px; border-radius:10px;
          border:1px solid #b9ccc2; background:#fff; color:var(--ink); font-size:15px; }
  main { width:100%; min-width:0; max-width:1240px; margin:0 auto; padding:16px 20px 60px; }
  .day { margin:26px 0 8px; font-size:14px; text-transform:uppercase; letter-spacing:.08em;
         color:var(--muted); }
  .grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:14px; }
  @media (max-width: 680px) { .grid { grid-template-columns:1fr; } }
  .card { background:var(--card); border:1px solid #e0e7dc; border-radius:14px; overflow:hidden; display:flex; flex-direction:column; }
  .cover { position:relative; aspect-ratio:16/7; background:#e4eee6; display:block; overflow:hidden; }
  .cover img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:block; }
  .cover.no-image { aspect-ratio:16/7; }
  .cover.no-image .fallback { font-size:22px; }
  .cover .fallback { position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
                     font:600 34px/1 -apple-system, "Segoe UI", sans-serif; color:#176b59; background:#e4eee6; }
  .card .body { padding:14px 16px 16px; display:flex; flex-direction:column; gap:8px; flex:1; }
  .card h2 { margin:0; font-size:17px; line-height:1.35; overflow-wrap:anywhere; }
  .when { color:var(--ink); font-size:13px; font-variant-numeric:tabular-nums; }
  .desc { margin:0; color:var(--muted); font-size:14px; line-height:1.4; display:-webkit-box;
          -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .place { color:var(--muted); font-size:13px; overflow-wrap:anywhere; }
  .card .foot { margin-top:auto; display:flex; align-items:center; justify-content:space-between; gap:10px; padding-top:6px; }
  .price { font-weight:600; font-size:15px; }
  .cta { background:var(--accent); color:#fff; border-radius:9px; padding:8px 14px;
         font-size:14px; font-weight:600; white-space:nowrap; }
  .cta:hover { text-decoration:none; filter:brightness(1.08); }
  .badge { display:inline-block; font-size:12px; padding:3px 9px; border-radius:999px;
           border:1px solid #d5e0d7; background:#edf3ed; color:var(--muted); margin-right:6px; }
  .cat-bar { display:contents; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; }
  .tags .badge { margin-right:0; }
  a { color:#176b59; text-decoration:none; font-size:14px; }
  a:hover { text-decoration:underline; }
  .empty { color:var(--muted); padding:40px 0; }
  footer { color:#5d6f6a; font-size:13px; text-align:center; padding:28px 20px 40px; }
  :root { --bg:#faf8f3; --ink:#20352d; --accent:#17654d; }
  header { max-width:1420px; padding:44px 28px 26px; }
  h1 { font-family:Georgia,serif; font-size:clamp(38px,5vw,66px); font-weight:500; line-height:1; }
  .layout { max-width:1420px; margin:auto; padding:0 28px; display:grid;
            grid-template-columns:270px minmax(0,1fr); gap:28px; align-items:start; }
  .sidebar { position:sticky; top:16px; max-height:calc(100vh - 32px); overflow:auto;
             background:white; border:1px solid #e4e6dc; border-radius:20px; padding:16px; }
  .sidebar h2 { font-size:18px; margin:0 0 8px; }
  .filters { position:static; background:none; border:0; }
  .filters > div { padding:6px 0; flex-wrap:wrap; overflow:visible; }
  .cat-bar { display:flex; flex-wrap:wrap; gap:6px; }
  #settings { background:none; border:0; border-top:1px solid #e4e6dc; margin-top:12px; }
  .settings-inner { padding:12px 0 0; }
  .sliders { grid-template-columns:1fr; gap:8px; }
  .slider-row span { flex-basis:102px; }
  .settings-row { display:grid; gap:12px; }
  .settings-row label { display:grid; grid-template-columns:1fr auto; gap:4px 8px; }
  .settings-row label .slider-hint { grid-column:1 / -1; }
  .settings-row input[type=range] { width:100%; grid-row:2; grid-column:1 / -1; margin:0; }
  .settings-row output { grid-row:1; grid-column:2; }
  .settings-actions { display:grid; }
  main { padding:0 0 40px; }
  .day { font-size:15px; color:var(--ink); margin:24px 0 14px; font-weight:700; letter-spacing:.045em; }
  .day:first-child { margin-top:4px; }
  .grid { grid-template-columns:repeat(auto-fit,minmax(min(100%, 265px),1fr)); gap:18px; }
  .card { border-radius:18px; box-shadow:0 5px 16px #2842320a; }
  .cover { aspect-ratio:16/9; }
  .card .body { padding:18px; gap:10px; }
  .card h2 { font-family:Georgia,serif; font-size:22px; font-weight:600; }
  .when { font-weight:700; color:#17654d; }
  .desc { -webkit-line-clamp:3; }
  .card details { font-size:14px; }
  .card summary { cursor:pointer; color:var(--accent); }
  .card [data-hide] { align-self:flex-start; font-size:12px; padding:4px 10px; color:var(--muted); }
  .card .foot { flex-wrap:wrap; }
  .pair-button { display:inline-block; background:var(--accent); color:#fff; border:0; margin-top:10px; }
  dialog { width:min(440px,calc(100% - 32px)); border:1px solid #d5e0d7; border-radius:20px;
           color:var(--ink); background:var(--card); padding:22px; box-shadow:0 12px 50px #17372b40; }
  dialog::backdrop { background:#17372b70; }
  dialog h2 { font-family:Georgia,serif; font-size:26px; margin:0 0 12px; }
  .pair-fields { display:grid; gap:12px; }
  .pair-fields label { display:grid; gap:4px; font-size:14px; font-weight:600; }
  .pair-fields input,.pair-fields select { width:100%; min-height:40px; padding:6px 10px;
         border:1px solid #b9ccc2; border-radius:8px; background:#fff; color:inherit; font:inherit; }
  .pair-actions { display:flex; gap:8px; margin-top:16px; }
  @media (max-width:760px) {
    header { padding:26px 16px 16px; }
    .layout { display:block; padding:0 16px; }
    .sidebar { position:static; max-height:none; margin-bottom:20px; }
  }
</style>
</head>
<body><style id="tz-design">
  :root {
    color-scheme: light;
    --bg:#FAFAFA; --card:#FFFFFF; --ink:#1A1A1A; --muted:#6B7280; --soft:#6B7280;
    --line:#E5E7EB; --accent:#2D5A3D; --accent-soft:#ECFDF5; --chip:#F3F4F6; --faint:#9CA3AF;
    --shadow:0 2px 8px rgba(0,0,0,.06); --shadow-hover:0 8px 24px rgba(0,0,0,.10);
  }
  html { scroll-behavior:smooth; }
  body { background:var(--bg); color:var(--ink); font:15px/1.6 "Inter","Manrope",-apple-system,"Segoe UI",system-ui,sans-serif;
         margin:0; padding:0; }
  header { position:sticky; top:0; z-index:40; background:rgba(250,250,250,.92); backdrop-filter:blur(10px);
           border-bottom:1px solid var(--line); padding:14px 28px 12px; display:flex; flex-wrap:wrap;
           align-items:center; gap:12px 20px; }
  .brand { display:flex; flex-direction:column; gap:1px; margin-right:auto; text-decoration:none; color:var(--ink); }
  .brand .logo { font:700 20px/1.2 "Inter",sans-serif; letter-spacing:-.02em; }
  .brand .logo-sub { font:12px/1.2 "Inter",sans-serif; color:var(--soft); letter-spacing:.04em; text-transform:uppercase; }
  .hero { max-width:1400px; margin:0 auto; padding:40px 28px 6px; }
  .hero h1 { font:700 52px/1.04 "Inter",sans-serif; letter-spacing:-.035em; margin:0 0 10px; color:var(--ink); }
  .hero-sub { margin:0; color:var(--muted); font:16px/1.5 "Inter",sans-serif; }
  @media (max-width:768px) { .hero { padding:26px 16px 4px; } .hero h1 { font-size:34px; } }

  /* Заглушка обложки: буква + категория */
  .cover .fallback { flex-direction:column; gap:6px; }
  .cover .fallback .letter { font:700 42px/1 "Inter",sans-serif; color:rgba(255,255,255,.92); }
  .cover .fallback .cat-label { font:500 11px/1 "Inter",sans-serif; text-transform:uppercase;
                                letter-spacing:.1em; color:rgba(255,255,255,.72); }
  .brand h1, header h1 { font:700 30px/1.15 "Inter","Manrope",sans-serif; letter-spacing:-.02em;
           margin:0; color:var(--ink); }
  .sub, header .sub { font:13px/1.4 "Inter",sans-serif; color:var(--soft); }
  .header-search { flex:1 1 320px; max-width:460px; position:relative; }
  .header-search input { width:100%; box-sizing:border-box; padding:10px 14px 10px 38px; border-radius:10px;
           border:1px solid var(--line); background:#fff; font:15px "Inter",sans-serif; color:var(--ink); }
  .header-search input:focus { outline:2px solid var(--accent); outline-offset:1px; border-color:transparent; }
  .header-search .icon { position:absolute; left:12px; top:50%; transform:translateY(-50%); color:var(--soft); font-size:14px; }
  .header-actions { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }

  .chip { border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:999px;
          padding:8px 14px; font:500 14px "Inter",sans-serif; cursor:pointer; transition:background .2s, color .2s, border-color .2s; }
  .chip:hover { background:var(--chip); }
  .chip[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); color:#fff; }
  .chip.primary { background:var(--ink); color:#fff; border-color:var(--ink); }
  .chip.primary:hover { opacity:.9; }

  .layout { display:grid; grid-template-columns:300px minmax(0,1fr); gap:28px;
            max-width:1400px; margin:0 auto; padding:28px 28px 64px; align-items:start; }
  .sidebar { position:sticky; top:96px; background:var(--card); border:1px solid var(--line);
             border-radius:14px; padding:20px; box-shadow:var(--shadow); max-height:calc(100vh - 120px); overflow:auto; }
  .sidebar h2 { font:600 16px/1.3 "Inter",sans-serif; margin:0 0 12px; letter-spacing:-.01em; }

  #settings { border-top:1px solid var(--line); margin-top:14px; padding-top:14px; }
  #settings summary { cursor:pointer; font:600 14px "Inter",sans-serif; color:var(--ink); list-style:none; }
  #settings summary::-webkit-details-marker { display:none; }
  #settings summary::before { content:"▸ "; color:var(--soft); }
  #settings[open] summary::before { content:"▾ "; }
  #settings[open] summary { margin-bottom:10px; }
  .filters { display:flex; flex-direction:column; gap:14px; }
  .filters > div { display:flex; flex-wrap:wrap; gap:8px; }
  .cat-bar { display:flex; flex-direction:column; gap:2px; width:100%; }
  .cat-check { display:flex; align-items:center; gap:10px; padding:7px 8px; border-radius:8px;
               font:14px "Inter",sans-serif; color:var(--ink); cursor:pointer; }
  .cat-check:hover { background:var(--chip); }
  .cat-check input { width:18px; height:18px; accent-color:var(--accent); }
  .cat-check .count { margin-left:auto; color:var(--soft); font:12px "Inter",sans-serif; }
  .genre-block { display:flex; flex-direction:column; gap:8px; }
  .genre-bar { display:flex; flex-wrap:wrap; gap:6px; }
  .genre-bar .chip { font-size:13px; padding:5px 10px; }
  .badge.genre { background:var(--accent-soft); color:var(--accent); }
  .filter-title { font:600 13px/1.2 "Inter",sans-serif; text-transform:uppercase; letter-spacing:.06em; color:var(--soft); margin:2px 0; }
  .sort-row { display:flex; flex-direction:column; gap:6px; }
  .sort-row select { padding:9px 12px; border-radius:10px; border:1px solid var(--line); background:#fff;
                     font:14px "Inter",sans-serif; color:var(--ink); }
  .reset-filters { width:100%; margin-top:8px; }

  .toolbar { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin:0 0 18px; }
  #activeChips { display:none; flex-wrap:wrap; gap:8px; }
  .view-toggle { display:flex; gap:2px; border:1px solid var(--line); background:#fff; border-radius:10px; padding:3px; flex:0 0 auto; }
  .view-btn { border:0; background:transparent; color:var(--soft); width:34px; height:28px; border-radius:7px;
              font-size:15px; line-height:1; cursor:pointer; transition:background .2s,color .2s; }
  .view-btn:hover { background:var(--chip); color:var(--ink); }
  .view-btn[aria-pressed="true"] { background:var(--ink); color:#fff; }

  /* Список: обложка слева, текст справа */
  .list-view .grid { display:flex; flex-direction:column; gap:12px; }
  .list-view .card { flex-direction:row; align-items:stretch; }
  .list-view .card .cover { flex:0 0 220px; aspect-ratio:auto; min-height:170px; }
  .list-view .card .body { flex:1; min-width:0; }
  .list-view .card h2 { -webkit-line-clamp:1; }
  .list-view .desc { -webkit-line-clamp:2; }
  @media (max-width:768px) {
    .list-view .card .cover { flex-basis:120px; min-height:140px; }
    .list-view .card h2 { -webkit-line-clamp:2; }
    .list-view .desc { display:none; }
  }

  #activeChips.on { display:flex; }
  #activeChips .chip { font-size:13px; padding:5px 10px; background:var(--accent-soft); border-color:transparent; color:var(--accent); }

  main { min-width:0; }
  .day { font:600 13px/1.2 "Inter",sans-serif; text-transform:uppercase; letter-spacing:.08em;
         color:var(--soft); margin:8px 0 14px; }
  .grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:24px; margin-bottom:44px; }
  @media (max-width:1200px) { .grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  @media (max-width:768px) { .grid { grid-template-columns:1fr; gap:16px; } }

  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; overflow:hidden;
          display:flex; flex-direction:column; box-shadow:var(--shadow); transition:transform .2s ease, box-shadow .2s ease; }
  .card:hover { transform:translateY(-4px); box-shadow:var(--shadow-hover); }
  .card .cover { aspect-ratio:16/9; flex:0 0 auto; }
  .cover { position:relative; display:block; background:linear-gradient(135deg,#EFEDE6,#E3E7E2); overflow:hidden; }
  .cover img { width:100%; height:100%; object-fit:cover; display:block; }
  .cover .fallback { position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
                     font:700 46px/1 "Inter",sans-serif; color:#C7CEC8; background:linear-gradient(135deg,#F3F1EA,#E7EBE6); }
  .cover.no-image { aspect-ratio:16/6; }
  .card .body { padding:20px; display:flex; flex-direction:column; gap:8px; flex:1; min-height:0; }
  .when { font:500 13px/1.2 "Inter",sans-serif; color:var(--accent); }
  .card h2 { font:600 19px/1.32 "Inter",sans-serif; letter-spacing:-.01em; margin:0;
             display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .desc { margin:0; color:var(--muted); font:14px/1.5 "Inter",sans-serif;
          display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
  .place { color:var(--soft); font:13px/1.4 "Inter",sans-serif; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; }
  .badge { background:var(--chip); color:#4B5563; border:0; border-radius:6px; padding:4px 10px;
           font:500 12px/1.3 "Inter",sans-serif; }
  .rating-badge { display:inline-flex; align-items:center; gap:6px; font:600 14px/1 "Inter",sans-serif; color:var(--ink); }
  .rating-badge .star { color:#D97706; }
  .card details { font:12px/1.5 "Inter",sans-serif; color:var(--muted); }
  .card details summary { cursor:pointer; color:var(--soft); }
  .foot { margin-top:auto; display:flex; align-items:center; justify-content:space-between; gap:10px; padding-top:8px; }
  .price { font:600 15px/1.2 "Inter",sans-serif; color:var(--ink); }
  .cta { background:var(--ink); color:#fff; border-radius:9px; padding:10px 16px; font:600 14px/1 "Inter",sans-serif;
         white-space:nowrap; text-decoration:none; transition:opacity .2s, transform .15s; }
  .cta:hover { opacity:.9; }
  .cta:active { transform:scale(.98); }
  .card-actions { display:flex; gap:6px; align-items:center; }
  .icon-btn { border:0; background:transparent; border-radius:9px; width:34px; height:34px;
              display:inline-flex; align-items:center; justify-content:center; cursor:pointer; font-size:16px;
              color:var(--faint); transition:background .2s,color .2s; }
  .icon-btn:hover { background:var(--chip); color:var(--ink); }
  .icon-btn[aria-pressed="true"] { color:#DC2626; border-color:#FCA5A5; background:#FEF2F2; }
  .hidden-toggle { align-self:flex-start; border:0; background:none; color:var(--faint); font:12px "Inter",sans-serif;
                   cursor:pointer; padding:0; text-decoration:none; opacity:.8; transition:opacity .2s,color .2s; }
  .hidden-toggle:hover { opacity:1; color:var(--muted); }

  .empty { color:var(--muted); padding:52px 24px; text-align:center; background:var(--card);
           border:1px solid var(--line); border-radius:14px; }
  .empty h3 { font:600 18px/1.3 "Inter",sans-serif; color:var(--ink); margin:0 0 8px; }
  .empty p { margin:0 0 16px; }
  .empty-actions { display:flex; gap:10px; justify-content:center; flex-wrap:wrap; }
  .slider-hint { display:block; font:12px/1.4 "Inter",sans-serif; color:var(--muted); margin-top:2px; }
  dialog { border:0; border-radius:16px; padding:24px; box-shadow:0 20px 60px rgba(0,0,0,.18); max-width:560px; width:92vw; }
  dialog h2 { font:600 22px/1.3 "Inter",sans-serif; margin:0 0 16px; }
  footer { color:var(--soft); font:13px/1.6 "Inter",sans-serif; text-align:center; padding:32px 20px 48px; border-top:1px solid var(--line); }
  a { color:var(--accent); }
  :focus-visible { outline:2px solid var(--accent); outline-offset:2px; }

  /* появление карточек */
  @keyframes riseIn { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
  .card { animation:riseIn .28s cubic-bezier(.4,0,.2,1) both; }
  @media (prefers-reduced-motion: reduce) { .card { animation:none; } html { scroll-behavior:auto; } }

  #openFilters { display:none; }
  .mobile-bar { display:none; }
  #closeFilters { display:none; margin-left:auto; }
  @media (max-width:768px) {
    header { padding:12px 16px; }
    .brand h1, header h1 { font-size:26px; }
    .layout { grid-template-columns:1fr; padding:16px 16px 96px; }
    .sidebar { position:fixed; left:0; right:0; bottom:0; top:auto; z-index:60; margin:0;
               border-radius:18px 18px 0 0; max-height:86vh; transform:translateY(105%);
               transition:transform .25s cubic-bezier(.4,0,.2,1); box-shadow:0 -10px 40px rgba(0,0,0,.18); }
    body.drawer-open .sidebar { transform:none; }
    body.drawer-open .mobile-bar { display:none; }
    body.drawer-open::after { content:""; position:fixed; inset:0; background:rgba(0,0,0,.35); z-index:55; }
    #openFilters { display:inline-flex; }
    .header-search { order:3; flex-basis:100%; }
    #closeFilters { display:inline-flex; margin-left:auto; }

    .mobile-bar { display:block; position:fixed; left:16px; right:16px; bottom:16px; z-index:70; }
    .mobile-bar .chip { width:100%; justify-content:center; padding:14px; background:var(--ink);
                        color:#fff; border-color:var(--ink); box-shadow:0 8px 24px rgba(0,0,0,.18); }
  }

  .plan-btn { border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:9px;
              padding:8px 12px; font:600 13px "Inter",sans-serif; cursor:pointer; white-space:nowrap;
              transition:background .2s, color .2s, border-color .2s; }
  .plan-btn:hover { background:var(--chip); }
  .plan-btn[aria-pressed="true"] { background:var(--accent-soft); border-color:transparent; color:var(--accent); }
  .plans-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }
  .plans-head h2 { margin:0; }
  .plans-cal { margin:14px 0 16px; }
  .cal-head { display:flex; align-items:center; gap:8px; font:600 14px "Inter",sans-serif; margin-bottom:10px; }
  .cal-head span { flex:1; text-align:center; text-transform:capitalize; }
  .cal-grid { display:grid; grid-template-columns:repeat(7,1fr); gap:4px; }
  .cal-dow { font:600 11px "Inter",sans-serif; color:var(--soft); text-align:center; padding-bottom:4px; }
  .cal-day { height:36px; display:flex; align-items:center; justify-content:center; border-radius:8px;
             border:1px solid transparent; font:13px "Inter",sans-serif; color:var(--ink); }
  .cal-day.has-plan { background:var(--accent-soft); color:var(--accent); font-weight:600; }
  .cal-day.today { border-color:var(--accent); }
  .cal-day.empty { color:transparent; }
  .plans-list { display:flex; flex-direction:column; gap:8px; max-height:220px; overflow:auto; }
  .plan-row { display:flex; align-items:center; gap:10px; border:1px solid var(--line); border-radius:10px; padding:8px 10px; }
  .plan-when { font:600 12px "Inter",sans-serif; color:var(--accent); white-space:nowrap; }
  .plan-title { flex:1; min-width:0; font:14px "Inter",sans-serif; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .plans-empty { color:var(--muted); font:14px "Inter",sans-serif; margin:4px 0; }
  .plans-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:16px; }
  .plans-note { font:12px "Inter",sans-serif; color:var(--muted); min-height:16px; margin:10px 0 0; }
</style>
<header>
  <a class="brand" href="#top" aria-label="Афиша Петербурга — на главную">
    <span class="logo">Афиша</span>
    <span class="logo-sub">Санкт-Петербург</span>
  </a>
  <div class="header-search">
    <span class="icon" aria-hidden="true">⌕</span>
    <input type="search" id="qTop" aria-label="Поиск событий" placeholder="Найти событие, место или адрес">
  </div>
  <div class="header-actions">
    <button class="chip" id="plansToggle" aria-label="Мои планы">Сходить · <span id="plansCount">0</span></button>
    <button class="chip" id="pairOpen">Подобрать на двоих</button>
    <button class="chip" id="settingsToggle" aria-expanded="false" aria-controls="settings">Настройки</button>
    <button class="chip" id="hiddenToggle" aria-pressed="false">Скрытые</button>
  </div>
</header>
<section class="hero" id="top">
  <h1>Что поделать на этой неделе</h1>
  <p class="hero-sub" id="sub"></p>
</section>
<div class="mobile-bar"><button class="chip" id="openFilters" aria-controls="sidebar" aria-expanded="false">Фильтры</button></div>
<div class="layout"><aside class="sidebar" id="sidebar" aria-label="Фильтры афиши">
<button class="chip" id="closeFilters" aria-label="Закрыть фильтры">Закрыть</button>
<h2>Фильтры</h2>
<div class="filters">
  <input type="search" id="q" hidden aria-hidden="true" tabindex="-1">
  <div>
    <button class="chip" data-range="today">Сегодня</button>
    <button class="chip" data-range="weekend">Выходные</button>
    <button class="chip" data-range="week" aria-pressed="true">7 дней</button>
    <button class="chip" data-range="all">Всё</button>
    <button class="chip" id="freeOnly" aria-pressed="false">Бесплатно</button>
    <div id="catBar" class="cat-bar" role="group" aria-label="Категории"></div>
    <div class="genre-block" id="genreBlock" hidden>
      <span class="filter-title">Жанр музыки</span>
      <div class="genre-bar" id="genreBar" role="group" aria-label="Жанры музыки"></div>
    </div>
    <div class="sort-row">
      <label class="filter-title" for="sortBy">Сортировка</label>
      <select id="sortBy">
        <option value="date">По дате</option>
        <option value="recommended">Рекомендуем</option>
        <option value="rating">По оценке</option>
        <option value="price">По цене</option>
      </select>
    </div>
    <button class="chip reset-filters" id="resetFilters">Сбросить фильтры</button>
  </div>
</div>
<details id="settings"><summary>Настройки вкусов</summary>
  <div class="settings-inner">
    <p class="settings-hint">Ползунки меняют порядок и фильтрацию на этой странице.
      Чтобы выпуск в MAX учитывал вкусы — скачайте файл и положите его в папку проекта.</p>
    <div id="sliders" class="sliders"></div>
    <div class="settings-row">
      <label>Бюджет на двоих, ₽<input type="range" id="budgetRange" min="0" max="5000" step="100"><output id="budgetOut"></output></label>
      <label>Новизна<input type="range" id="explorationRange" min="0" max="1" step="0.05"><output id="explorationOut"></output>
        <span class="slider-hint" id="explorationHint"></span></label>
      <label>Разнообразие<input type="range" id="diversityRange" min="0" max="1" step="0.05"><output id="diversityOut"></output>
        <span class="slider-hint" id="diversityHint"></span></label>
    </div>
    <div class="settings-actions">
      <button class="chip" id="tasteToggle" aria-pressed="false">Сначала интересное</button>
      <button class="chip" id="downloadProfile">Скачать profile.local.json</button>
      <button class="chip" id="resetProfile">Сбросить</button>
    </div>
  </div>
</details>
</aside><main><div class="toolbar"><div id="activeChips" aria-live="polite"></div>
<div class="view-toggle" role="group" aria-label="Вид списка">
  <button type="button" class="view-btn" data-view="grid" aria-pressed="true" title="Сетка" aria-label="Показать сеткой">▦</button>
  <button type="button" class="view-btn" data-view="list" aria-pressed="false" title="Список" aria-label="Показать списком">☰</button>
</div></div><div id="list"></div></main></div>
<dialog id="pairDialog" aria-labelledby="pairTitle">
  <form id="pairForm">
    <h2 id="pairTitle">Планы на двоих сегодня</h2>
    <div class="pair-fields">
      <label>Чего хочется Артёму<select id="pairArtem"></select></label>
      <label>Чего хочется Лизе<select id="pairLiza"></select></label>
      <label>Бюджет на двоих, ₽<input id="pairBudget" type="number" min="0" max="5000" step="100" required></label>
      <label>Начало не раньше, МСК<input id="pairTime" type="time" value="18:00" required></label>
    </div>
    <div class="pair-actions">
      <button class="chip pair-button" type="submit">Показать варианты</button>
      <button class="chip" id="pairCancel" type="button">Отмена</button>
    </div>
  </form>
</dialog>

<dialog id="plansDialog" aria-labelledby="plansTitle">
  <div class="plans-head">
    <h2 id="plansTitle">Мои планы</h2>
    <button type="button" class="icon-btn" id="plansClose" aria-label="Закрыть">✕</button>
  </div>
  <div class="plans-cal" id="plansCal"></div>
  <div class="plans-list" id="plansList"></div>
  <div class="plans-actions">
    <button type="button" class="chip primary" id="plansIcs">В календарь (.ics)</button>
    <button type="button" class="chip" id="plansCopy">Скопировать для MAX</button>
    <button type="button" class="chip" id="plansTelegram">В Telegram</button>
  </div>
  <p class="plans-note" id="plansNote" role="status"></p>
</dialog>
<footer>Собрано автоматически. Время и цены — по данным площадок; перед выходом сверяйтесь со ссылкой.<br><a href="sources.html">Источники</a> · <a href="https://github.com/artempodvol/spb-afisha">Исходники и правила отбора</a></footer>
<script>
const EVENTS = ${data};
const GENERATED = ${JSON.stringify(generated)};
const PROFILE = ${JSON.stringify(profile)};
const CAT_LABELS = ${JSON.stringify(CATEGORY_LABELS)};
const GENRES = ${JSON.stringify(GENRES)};
const list = document.getElementById('list');
const q = document.getElementById('q');
const state = { range: 'week', cats: new Set(), text: '', byTaste: false, freeOnly: false, sort: 'date', plansOnly: false, view: 'grid', genre: null };
const PLAN_KEY = 'afisha-plans';
const VIEW_KEY = 'afisha-view';
let plans = readPlans();

function applyView(view) {
  state.view = view === 'list' ? 'list' : 'grid';
  list.classList.toggle('list-view', state.view === 'list');
  document.querySelectorAll('.view-btn').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
  try { localStorage.setItem(VIEW_KEY, state.view); } catch (error) { /* приватный режим */ }
}

function storedView() {
  try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch (error) { return 'grid'; }
}

document.querySelectorAll('.view-btn').forEach(button => {
  button.onclick = () => applyView(button.dataset.view);
});
applyView(storedView());

const msk = iso => new Date(iso);
const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(d);
const weekdayShort = d => new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', weekday: 'short' }).format(d);
const isWeekend = d => ['Sat', 'Sun'].includes(weekdayShort(d));
const dayLabel = d => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow',
  weekday: 'long', day: 'numeric', month: 'long' }).format(d);
const timeLabel = d => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow',
  hour: '2-digit', minute: '2-digit' }).format(d);
const money = v => new Intl.NumberFormat('ru-RU').format(v) + ' ₽';

const PAIR_CATEGORIES = new Set(['cinema', 'musical', 'concert', 'theatre', 'dance']);

function priceText(e) {
  if (e.free) return 'бесплатно';
  if (e.priceMin == null) return 'цена по ссылке';
  const pair = PAIR_CATEGORIES.has(e.category);
  const factor = pair ? 2 : 1;
  const min = e.priceMin * factor;
  const max = (e.priceMax ?? e.priceMin) * factor;
  const money2 = v => new Intl.NumberFormat('ru-RU').format(v) + ' ₽';
  return (min === max ? money2(min) : money2(min) + '–' + money2(max)) + (pair ? ' на двоих' : '');
}

function visible() {
  const now = Date.now();
  const today = dayKey(new Date());
  const week = new Date(now + 7 * 864e5);
  return EVENTS.filter(e => {
    const hidden = Array.isArray(profile.ignoredEventIds) && profile.ignoredEventIds.includes(e.id);
    if (showHidden) return hidden;
    if (hidden) return false;
    const start = msk(e.start);
    if (state.range === 'today' && dayKey(start) !== today) return false;
    if (state.pair && !e.openNow && !e.finish && (
      Date.parse(e.start) < now || timeLabel(start) < state.pair.time
    )) return false;
    const minForTwo = e.free ? 0 : e.priceMin == null ? null : e.priceMin * 2;
    if (state.pair && minForTwo != null && minForTwo > state.pair.budget) return false;
    if (state.range === 'week' && start > week) return false;
    if (state.range === 'weekend' && !isWeekend(start)) return false;
    if (state.freeOnly && !e.free) return false;
    if (state.cats.size && !state.cats.has(e.category)) return false;
    if (state.genre && (e.category !== 'concert' || !(e.genres || []).includes(state.genre))) return false;
    if (state.plansOnly && !plans.has(e.id)) return false;
    // «Выключено» ползунком — категория исчезает со страницы
    if (weightOf(e.category) <= 1) return false;
    if (state.text) {
      const hay = [e.title, e.venue, e.address, e.categoryLabel].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(state.text)) return false;
    }
    return true;
  });
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

const COVER_GRADIENTS = {
  cinema: 'linear-gradient(135deg,#1E2A4A,#2B3E6B)',
  theatre: 'linear-gradient(135deg,#4A1E28,#6B2B3A)',
  concert: 'linear-gradient(135deg,#3A2450,#57307A)',
  musical: 'linear-gradient(135deg,#3A2A5A,#5A3F86)',
  games: 'linear-gradient(135deg,#1B4D3E,#2D5A3D)',
  museum: 'linear-gradient(135deg,#6B4E1E,#8A6A2F)',
  dance: 'linear-gradient(135deg,#4A2A1E,#7A4530)',
  active: 'linear-gradient(135deg,#1E4A3A,#2E6B52)',
  craft: 'linear-gradient(135deg,#4A3A1E,#6B5630)',
  lecture: 'linear-gradient(135deg,#2A3A4A,#3E566B)',
  food: 'linear-gradient(135deg,#5A2A1E,#7A4030)',
};

function coverFor(event) {
  const image = safeUrl(event.image);
  const target = safeUrl(event.url) || safeUrl(event.booking);
  const letter = esc((event.categoryLabel || '•').slice(0, 1));
  const category = esc(event.categoryLabel || '');
  const gradient = COVER_GRADIENTS[event.category] || 'linear-gradient(135deg,#3A4440,#54605A)';
  const inner = '<span class="fallback" aria-hidden="true" style="background:' + gradient + '">' +
    '<span class="letter">' + letter + '</span><span class="cat-label">' + category + '</span></span>' +
    (image ? '<img src="' + esc(image) + '" alt="" loading="lazy" decoding="async" ' +
      'referrerpolicy="no-referrer" onerror="this.remove()">' : '');
  const className = image ? 'cover' : 'cover no-image';
  return target
    ? '<a class="' + className + '" href="' + esc(target) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc(event.title) + '">' + inner + '</a>'
    : '<div class="' + className + '">' + inner + '</div>';
}

function cardFor(event) {
  const when = event.openNow ? 'сейчас'
    : event.finish ? 'до ' + new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(msk(event.finish))
    : timeLabel(msk(event.start));
  const place = [event.venue, event.address].filter(Boolean).join(', ');
  const link = safeUrl(event.url);
  const booking = safeUrl(event.booking);
  const seenTags = new Set([String(event.categoryLabel).toLowerCase(), String(event.source || '').toLowerCase()]);
  const extraTags = (event.tags || []).filter(tag => {
    const key = String(tag).toLowerCase();
    if (!key || seenTags.has(key)) return false;
    seenTags.add(key);
    return true;
  }).filter(tag => !/^(концерт|concert|kassir|timepad|vk|telegram|билеты|tickets)$/i.test(tag)).slice(0, 2);
  const genreTags = (event.genres || []).map(genre =>
    '<span class="badge genre">' + esc(GENRES[genre] || genre) + '</span>').join('');
  const tags = '<span class="badge">' + esc(event.categoryLabel) + '</span>' +
    genreTags +
    (event.source ? '<span class="badge">' + esc(event.source) + '</span>' : '') +
    extraTags.map(tag => '<span class="badge">' + esc(tag) + '</span>').join('');

  const labels = { interests:'Интересы', budget:'Бюджет', completeness:'Данные', timing:'Время', promo:'Акция' };
  const rating = event.rating;
  const breakdown = rating ? '<details><summary>Из чего оценка</summary>' +
    Object.entries(rating.criteria).map(([key, part]) =>
      '<div>' + esc(labels[key]) + ' · ' + esc(part.points) + '/' + esc(part.max) +
      ' · ' + esc(part.note) + '</div>').join('') + '</details>' : '';
  const inPlans = plans.has(event.id);
  return '<article class="card" id="' + esc(event.id) + '">' + coverFor(event) +
    '<div class="body">' +
      '<div class="when">' + esc(when) + '</div>' +
      '<h2>' + esc(event.title) + '</h2>' +
      (event.summary ? '<p class="desc">' + esc(event.summary) + '</p>' : '') +
      (place ? '<div class="place">' + esc(place) + '</div>' : '') +
      '<div class="tags">' + tags + '</div>' +
      (rating ? '<div class="rating-badge"><span class="star" aria-hidden="true">★</span>' +
        esc(rating.score) + '/10</div>' : '') +
      breakdown +
      '<div class="foot"><span class="price">' + esc(priceText(event)) + '</span>' +
        '<div class="card-actions">' +
          '<button type="button" class="plan-btn" data-plan="' + esc(event.id) + '" aria-pressed="' + String(inPlans) +
            '">' + (inPlans ? 'В планах ✓' : 'Сходить') + '</button>' +
          '<button type="button" class="icon-btn" data-share="' + esc(event.id) + '" aria-label="Поделиться событием">↗</button>' +
          (link ? '<a class="cta" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Подробнее →</a>'
                : booking ? '<a class="cta" href="' + esc(booking) + '" target="_blank" rel="noopener noreferrer">Билеты →</a>' : '') +
        '</div>' +
      '</div>' +
      '<button type="button" class="hidden-toggle" data-hide="' + esc(event.id) + '">' +
        (showHidden ? 'Восстановить' : 'Скрыть событие') + '</button>' +
    '</div></article>';
}

function sortEvents(items) {
  const byDate = (a, b) => Date.parse(a.start) - Date.parse(b.start);
  if (state.byTaste) return [...items].sort((a, b) => tasteScore(b) - tasteScore(a) || byDate(a, b));
  if (state.sort === 'recommended') {
    const ranked = [...items].sort((a, b) => (b.rating?.score || 0) - (a.rating?.score || 0) || byDate(a, b));
    const seen = new Set();
    const best = [];
    const rest = [];
    for (const item of ranked) {
      if (!seen.has(item.category)) { seen.add(item.category); best.push(item); }
      else rest.push(item);
    }
    return [...best, ...rest];
  }
  if (state.sort === 'rating') {
    return [...items].sort((a, b) => (b.rating?.score || 0) - (a.rating?.score || 0) || byDate(a, b));
  }
  if (state.sort === 'price') {
    const priceOf = event => event.free ? 0 : event.priceMin == null ? Infinity : event.priceMin * 2;
    return [...items].sort((a, b) => priceOf(a) - priceOf(b) || byDate(a, b));
  }
  return [...items].sort(byDate);
}

function activeFilterChips() {
  const host = document.getElementById('activeChips');
  const period = { today: 'Сегодня', weekend: 'Выходные', week: '7 дней', all: 'Всё' };
  const chips = [];
  if (state.range !== 'all') chips.push(['range', period[state.range] || state.range]);
  if (state.freeOnly) chips.push(['free', 'Бесплатно']);
  for (const category of state.cats) chips.push(['cat:' + category, CAT_LABELS[category] || category]);
  if (state.text) chips.push(['text', '«' + state.text + '»']);
  if (state.genre) chips.push(['genre', 'Жанр: ' + (GENRES[state.genre] || state.genre)]);
  if (state.plansOnly) chips.push(['plans', 'Мои планы']);
  host.innerHTML = chips.map(([key, label]) =>
    '<button type="button" class="chip" data-clear="' + esc(key) + '" aria-label="Убрать фильтр ' + esc(label) + '">' +
    esc(label) + ' ✕</button>').join('');
  host.classList.toggle('on', chips.length > 0);
}

function render() {
  const items = sortEvents(visible());
  activeFilterChips();
  const scoreOption = document.querySelector('#sortBy option[value="rating"]');
  if (scoreOption) {
    const scores = items.map(event => event.rating?.score).filter(value => typeof value === 'number');
    scoreOption.textContent = state.sort === 'rating' && scores.length
      ? 'По оценке (' + Math.min(...scores) + '–' + Math.max(...scores) + ')'
      : 'По оценке';
  }
  document.getElementById('sub').textContent =
    items.length + (items.length % 10 === 1 && items.length % 100 !== 11 ? ' событие' : ' событий') +
    ' · обновлено ' + new Date(GENERATED).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  if (!items.length) {
    const names = [...state.cats].map(category => CAT_LABELS[category] || category);
    const hint = names.length
      ? 'Попробуйте снять «' + names.join('», «') + '» или расширить период.'
      : 'Попробуйте расширить период или снять фильтры.';
    list.innerHTML = '<div class="empty"><h3>По вашим фильтрам ничего не нашлось</h3>' +
      '<p>' + esc(hint) + '</p>' +
      '<div class="empty-actions"><button type="button" class="chip primary" id="emptyReset">Сбросить фильтры</button></div></div>';
    document.getElementById('emptyReset').onclick = () => document.getElementById('resetFilters').click();
    return;
  }
  // По дате — с заголовками дней; другие сортировки — единой сеткой.
  if (state.sort !== 'date' || state.byTaste) {
    list.innerHTML = '<div class="grid">' + items.map(cardFor).join('') + '</div>';
    return;
  }
  const groups = new Map();
  for (const event of items) {
    const key = dayKey(msk(event.start));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(event);
  }
  list.innerHTML = [...groups].map(([, dayEvents]) =>
    '<div class="day">' + dayLabel(msk(dayEvents[0].start)) + '</div>' +
    '<div class="grid">' + dayEvents.map(cardFor).join('') + '</div>').join('');
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[ch]));
}

document.querySelectorAll('[data-range]').forEach(button => button.onclick = () => {
  state.pair = null;
  document.querySelectorAll('[data-range]').forEach(other => other.setAttribute('aria-pressed', 'false'));
  button.setAttribute('aria-pressed', 'true');
  state.range = button.dataset.range; render();
});
const cats = [...new Set(EVENTS.map(e => e.category))]
  .sort((a, b) => (CAT_LABELS[a] || a).localeCompare(CAT_LABELS[b] || b, 'ru'));
const catBar = document.getElementById('catBar');

function buildCategories() {
  catBar.innerHTML = '';
  for (const category of cats) {
    const count = EVENTS.filter(event => event.category === category).length;
    const row = document.createElement('label');
    row.className = 'cat-check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = category;
    box.checked = state.cats.has(category);
    box.onchange = () => {
      if (box.checked) state.cats.add(category); else state.cats.delete(category);
      render();
    };
    const name = document.createElement('span');
    name.textContent = CAT_LABELS[category] || category;
    const badge = document.createElement('span');
    badge.className = 'count';
    badge.textContent = String(count);
    row.append(box, name, badge);
    catBar.append(row);
  }
}
buildCategories();

const genreBlock = document.getElementById('genreBlock');
const genreBar = document.getElementById('genreBar');
const genreCounts = new Map();
for (const event of EVENTS) {
  for (const genre of event.genres || []) genreCounts.set(genre, (genreCounts.get(genre) || 0) + 1);
}

function buildGenres() {
  genreBar.innerHTML = '';
  if (!genreCounts.size) { genreBlock.hidden = true; return; }
  genreBlock.hidden = false;
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'chip';
  all.textContent = 'Все';
  all.setAttribute('aria-pressed', String(state.genre === null));
  all.onclick = () => { state.genre = null; buildGenres(); render(); };
  genreBar.append(all);
  for (const [genre, count] of [...genreCounts.entries()].sort((a, b) => b[1] - a[1])) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.genre = genre;
    button.textContent = (GENRES[genre] || genre) + ' · ' + count;
    button.setAttribute('aria-pressed', String(state.genre === genre));
    button.onclick = () => { state.genre = state.genre === genre ? null : genre; buildGenres(); render(); };
    genreBar.append(button);
  }
}
buildGenres();

const qTop = document.getElementById('qTop');
function applySearch(value) {
  q.value = value;
  qTop.value = value;
  state.text = value.trim().toLowerCase();
  render();
}
q.oninput = () => applySearch(q.value);
qTop.oninput = () => applySearch(qTop.value);

document.getElementById('freeOnly').onclick = (event) => {
  state.freeOnly = !state.freeOnly;
  event.currentTarget.setAttribute('aria-pressed', String(state.freeOnly));
  render();
};

document.getElementById('sortBy').onchange = (event) => { state.sort = event.target.value; render(); };

document.getElementById('resetFilters').onclick = () => {
  state.range = 'week';
  state.cats.clear();
  state.genre = null;
  state.freeOnly = false;
  state.plansOnly = false;
  state.text = '';
  state.sort = 'date';
  document.querySelectorAll('[data-range]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.range === 'week')));
  document.getElementById('freeOnly').setAttribute('aria-pressed', 'false');
  document.getElementById('plansToggle').setAttribute('aria-pressed', 'false');
  updatePlansCount();
  document.getElementById('sortBy').value = 'date';
  applySearch('');
  buildCategories();
  buildGenres();
  render();
};

document.getElementById('plansToggle').onclick = () => { renderPlans(); plansDialog.showModal(); };

document.getElementById('openFilters').onclick = () => document.body.classList.add('drawer-open');
document.getElementById('closeFilters').onclick = () => document.body.classList.remove('drawer-open');

document.getElementById('activeChips').addEventListener('click', (event) => {
  const button = event.target.closest('[data-clear]');
  if (!button) return;
  const key = button.dataset.clear;
  if (key === 'free') state.freeOnly = false;
  else if (key === 'plans') state.plansOnly = false;
  else if (key === 'text') { state.text = ''; q.value = ''; qTop.value = ''; }
  else if (key === 'range') {
    state.range = 'all';
    document.querySelectorAll('[data-range]').forEach(item =>
      item.setAttribute('aria-pressed', String(item.dataset.range === 'all')));
  } else if (key.startsWith('cat:')) state.cats.delete(key.slice(4));
  render();
});

// --- настройки вкусов: ползунки, импорт/экспорт профиля ---
const DEFAULT_PROFILE = PROFILE;
let profile = readProfile();
let byTaste = false;
let showHidden = false;
document.getElementById('hiddenToggle').onclick = event => {
  showHidden = !showHidden;
  event.currentTarget.setAttribute('aria-pressed', String(showHidden));
  render();
};
list.addEventListener('click', event => {
  const planButton = event.target.closest('button[data-plan]');
  if (planButton) {
    const id = planButton.dataset.plan;
    if (plans.has(id)) plans.delete(id); else plans.add(id);
    writePlans();
    updatePlansCount();
    render();
    return;
  }

  const shareButton = event.target.closest('button[data-share]');
  if (shareButton) { shareEvent(shareButton.dataset.share); return; }

  const button = event.target.closest('button[data-hide]');
  if (!button) return;
  const ids = new Set(Array.isArray(profile.ignoredEventIds) ? profile.ignoredEventIds : []);
  if (showHidden) ids.delete(button.dataset.hide);
  else ids.add(button.dataset.hide);
  profile.ignoredEventIds = [...ids];
  writeProfile();
  render();
});

function readPlans() {
  try {
    // переносим старые отметки «Избранное», если планов ещё нет
    const raw = localStorage.getItem(PLAN_KEY) || localStorage.getItem('afisha-favorites');
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list : []);
  } catch (error) { return new Set(); }
}

function writePlans() {
  try { localStorage.setItem(PLAN_KEY, JSON.stringify([...plans])); } catch (error) { /* приватный режим */ }
}

function updatePlansCount() {
  const counter = document.getElementById('plansCount');
  if (counter) counter.textContent = String(plans.size);
}

const plansDialog = document.getElementById('plansDialog');
const plansList = document.getElementById('plansList');
const plansCal = document.getElementById('plansCal');
const plansNote = document.getElementById('plansNote');
let calMonth = new Date();

function plansEvents() {
  return EVENTS.filter(event => plans.has(event.id))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

function renderPlansCalendar(chosen) {
  const byDay = new Map();
  for (const event of chosen) {
    const key = dayKey(msk(event.start));
    byDay.set(key, (byDay.get(key) || 0) + 1);
  }
  const first = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const total = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0).getDate();
  const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' }).format(first);
  const dow = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(day => '<div class="cal-dow">' + day + '</div>').join('');
  let cells = '';
  for (let i = 0; i < offset; i += 1) cells += '<div class="cal-day empty"></div>';
  for (let day = 1; day <= total; day += 1) {
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' })
      .format(new Date(calMonth.getFullYear(), calMonth.getMonth(), day, 12));
    const count = byDay.get(key) || 0;
    const today = key === dayKey(new Date()) ? ' today' : '';
    cells += '<div class="cal-day' + (count ? ' has-plan' : '') + today + '" title="' +
      (count ? 'Планов: ' + count : '') + '">' + day + '</div>';
  }
  plansCal.innerHTML = '<div class="cal-head"><button type="button" class="icon-btn" id="calPrev" aria-label="Предыдущий месяц">‹</button>' +
    '<span>' + esc(monthName) + '</span>' +
    '<button type="button" class="icon-btn" id="calNext" aria-label="Следующий месяц">›</button></div>' +
    '<div class="cal-grid">' + dow + cells + '</div>';
  document.getElementById('calPrev').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderPlans(); };
  document.getElementById('calNext').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderPlans(); };
}

function renderPlans() {
  updatePlansCount();
  const chosen = plansEvents();
  renderPlansCalendar(chosen);
  plansList.innerHTML = chosen.length ? chosen.map(event =>
    '<div class="plan-row">' +
      '<span class="plan-when">' + esc(dayLabel(msk(event.start))) + ', ' + esc(timeLabel(msk(event.start))) + '</span>' +
      '<span class="plan-title">' + esc(event.title) + '</span>' +
      '<button type="button" class="icon-btn" data-plan-remove="' + esc(event.id) + '" aria-label="Убрать из планов">✕</button>' +
    '</div>').join('')
    : '<p class="plans-empty">Пока пусто. Нажмите «Сходить» на карточке — событие появится здесь и в календаре.</p>';
  plansNote.textContent = chosen.length ? 'Событий в планах: ' + chosen.length : '';
}

function icsStamp(value) {
  return new Date(value).toISOString().slice(0, 19).replace(/-/g, '').replace(/:/g, '') + 'Z';
}

function icsText(value) {
  const BS = String.fromCharCode(92);
  const text = String(value == null ? '' : value);
  return text.split(BS).join(BS + BS)
    .split(';').join(BS + ';')
    .split(',').join(BS + ',')
    .split(String.fromCharCode(13)).join(BS + 'n')
    .split(String.fromCharCode(10)).join(BS + 'n');
}

function buildIcs(list) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Afisha SPb//RU', 'CALSCALE:GREGORIAN'];
  for (const event of list) {
    lines.push('BEGIN:VEVENT');
    lines.push('UID:' + event.id + '@spb-afisha');
    lines.push('DTSTAMP:' + icsStamp(new Date()));
    lines.push('DTSTART:' + icsStamp(event.start));
    const end = event.finish || new Date(Date.parse(event.start) + 2 * 3600e3).toISOString();
    lines.push('DTEND:' + icsStamp(end));
    lines.push('SUMMARY:' + icsText(event.title));
    const place = [event.venue, event.address].filter(Boolean).join(', ');
    if (place) lines.push('LOCATION:' + icsText(place));
    const description = [event.summary, event.url].filter(Boolean).join(String.fromCharCode(10));
    if (description) lines.push('DESCRIPTION:' + icsText(description));
    if (event.url) lines.push('URL:' + event.url);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join(String.fromCharCode(13, 10));
}

function downloadIcs(list) {
  const blob = new Blob([buildIcs(list)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'afisha-plans.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function plansText(list) {
  const NL = String.fromCharCode(10);
  return 'Мои планы (' + list.length + '):' + list.map(event =>
    NL + '• ' + dayLabel(msk(event.start)) + ', ' + timeLabel(msk(event.start)) + ' — ' + event.title +
    (event.venue ? ', ' + event.venue : '') + (event.url ? NL + '  ' + event.url : '')).join('');
}

async function notifyMax(text) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const response = await fetch('http://127.0.0.1:8787/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    return response.ok;
  } catch (error) {
    return false;
  }
}

document.getElementById('plansClose').onclick = () => plansDialog.close();
document.getElementById('plansIcs').onclick = () => {
  const list = plansEvents();
  if (!list.length) { plansNote.textContent = 'Сначала добавьте события кнопкой «Сходить».'; return; }
  downloadIcs(list);
  plansNote.textContent = 'Файл .ics скачан — откройте его в календаре.';
};
document.getElementById('plansCopy').onclick = async () => {
  const list = plansEvents();
  if (!list.length) { plansNote.textContent = 'Сначала добавьте события кнопкой «Сходить».'; return; }
  const text = plansText(list);
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch (error) { copied = false; }
  const sent = await notifyMax(text);
  plansNote.textContent = sent
    ? 'Отправлено в бот MAX' + (copied ? ' и скопировано.' : '.')
    : (copied ? 'Скопировано. Чтобы бот MAX прислал сообщение, запустите локально: node tools/plan-relay.mjs'
              : 'Не удалось скопировать — откройте сайт по https.');
};
document.getElementById('plansTelegram').onclick = () => {
  const list = plansEvents();
  if (!list.length) { plansNote.textContent = 'Сначала добавьте события кнопкой «Сходить».'; return; }
  const url = 'https://t.me/share/url?url=' + encodeURIComponent(location.href.split('#')[0]) +
    '&text=' + encodeURIComponent(plansText(list));
  window.open(url, '_blank', 'noopener');
};
plansList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-plan-remove]');
  if (!button) return;
  plans.delete(button.dataset.planRemove);
  writePlans();
  renderPlans();
  render();
});
updatePlansCount();

async function shareEvent(id) {
  const event = EVENTS.find(item => item.id === id);
  if (!event) return;
  const url = safeUrl(event.url) || safeUrl(event.booking) ||
    location.href.split('#')[0] + '#' + encodeURIComponent(id);
  const data = { title: event.title, text: event.title + ' · ' + dayLabel(msk(event.start)), url };
  try {
    if (navigator.share) { await navigator.share(data); return; }
  } catch (error) { /* пользователь отменил */ }
  try { await navigator.clipboard.writeText(url); } catch (error) { /* нет доступа */ }
}

function readProfile() {
  try {
    const raw = localStorage.getItem('afisha-profile');
    if (raw) return JSON.parse(raw);
  } catch (error) { /* приватный режим — работаем с умолчаниями */ }
  return JSON.parse(JSON.stringify(DEFAULT_PROFILE));
}

function writeProfile() {
  try { localStorage.setItem('afisha-profile', JSON.stringify(profile)); } catch (error) { /* ignore */ }
}

function weightOf(category) {
  const value = profile.categories ? profile.categories[category] : null;
  return value == null ? 5 : Number(value);
}

function tasteScore(event) {
  let score = (weightOf(event.category) - 5) * 0.35;
  const perTicket = event.priceMax != null ? event.priceMax : event.priceMin;
  const forTwo = event.free ? 0 : perTicket != null ? perTicket * 2 : null;
  const budget = profile.budget || { preferred: 2000, max: 3000 };
  if (event.free) score += 1;
  else if (forTwo != null) score += forTwo <= budget.preferred ? 0.9 : forTwo <= budget.max ? 0.2 : -2;
  if (event.finish) score -= 0.5;
  if (state.pair) {
    score += (state.pair.artem === event.category ? 2 : 0) + (state.pair.liza === event.category ? 2 : 0);
    if (forTwo == null) score -= 0.8;
  }
  return score;
}

function buildSliders() {
  const host = document.getElementById('sliders');
  host.innerHTML = '';
  for (const category of Object.keys(CAT_LABELS)) {
    const row = document.createElement('label');
    row.className = 'slider-row';
    const name = document.createElement('span');
    name.textContent = CAT_LABELS[category];
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0'; input.max = '10'; input.step = '1';
    input.value = String(weightOf(category));
    const out = document.createElement('output');
    out.textContent = input.value;
    input.oninput = () => {
      profile.categories = profile.categories || {};
      profile.categories[category] = Number(input.value);
      out.textContent = input.value;
      writeProfile();
      render();
    };
    row.append(name, input, out);
    host.append(row);
  }
}

const budgetRange = document.getElementById('budgetRange');
const explorationRange = document.getElementById('explorationRange');
const diversityRange = document.getElementById('diversityRange');
const pairDialog = document.getElementById('pairDialog');
for (const id of ['pairArtem', 'pairLiza']) {
  const select = document.getElementById(id);
  select.add(new Option('Открыт к разному', ''));
  for (const [key, label] of Object.entries(CAT_LABELS)) select.add(new Option(label, key));
}
document.getElementById('pairOpen').onclick = () => {
  document.getElementById('pairBudget').value = profile.budget?.preferred ?? 2000;
  pairDialog.showModal();
};
document.getElementById('pairCancel').onclick = () => pairDialog.close();
document.getElementById('pairForm').onsubmit = event => {
  event.preventDefault();
  const artem = document.getElementById('pairArtem').value;
  const liza = document.getElementById('pairLiza').value;
  const budget = document.getElementById('pairBudget').valueAsNumber;
  profile.categories = Object.fromEntries(Object.keys(CAT_LABELS).map(key =>
    [key, key === artem && key === liza ? 10 : key === artem || key === liza ? 9 : 5]));
  profile.budget = { ...profile.budget, preferred: budget, max: budget };
  budgetRange.value = String(budget);
  document.getElementById('budgetOut').textContent = budget + ' ₽';
  document.querySelector('[data-range="today"]').click();
  state.cats.clear();
  state.text = '';
  q.value = '';
  qTop.value = '';
  state.freeOnly = budget === 0;
  document.getElementById('freeOnly').setAttribute('aria-pressed', String(state.freeOnly));
  buildCategories();
  showHidden = false;
  document.getElementById('hiddenToggle').setAttribute('aria-pressed', 'false');
  state.byTaste = true;
  state.pair = { artem, liza, budget, time: document.getElementById('pairTime').value };
  document.getElementById('tasteToggle').setAttribute('aria-pressed', 'true');
  buildSliders();
  writeProfile();
  pairDialog.close();
  render();
};

budgetRange.value = String((profile.budget || {}).preferred || 2000);
explorationRange.value = String(profile.exploration == null ? 0.5 : profile.exploration);
diversityRange.value = String(profile.diversity == null ? 0.6 : profile.diversity);
document.getElementById('budgetOut').textContent = budgetRange.value + ' ₽';
document.getElementById('explorationOut').textContent = explorationRange.value;
document.getElementById('diversityOut').textContent = diversityRange.value;

budgetRange.oninput = () => {
  profile.budget = profile.budget || {};
  profile.budget.preferred = Number(budgetRange.value);
  profile.budget.max = Math.max(Number(budgetRange.value), 3000);
  document.getElementById('budgetOut').textContent = budgetRange.value + ' ₽';
  writeProfile(); render();
};

// Подсказки: что именно изменится, если подвинуть ползунок
function explorationHint(value) {
  const level = Number(value);
  if (level <= 0.25) return 'Только проверенные места, без сюрпризов';
  if (level <= 0.55) return 'Баланс между проверенным и новым';
  if (level <= 0.8) return 'Больше новых событий, меньше повторений';
  return 'Только свежие события';
}
function diversityHint(value) {
  const level = Number(value);
  if (level <= 0.25) return 'Похожие события подряд';
  if (level <= 0.6) return 'Умеренное разнообразие';
  return 'Максимально разные категории';
}
function updateHints() {
  const exploration = document.getElementById('explorationHint');
  const diversity = document.getElementById('diversityHint');
  if (exploration) exploration.textContent = explorationHint(explorationRange.value);
  if (diversity) diversity.textContent = diversityHint(diversityRange.value);
}
updateHints();

explorationRange.oninput = () => {
  profile.exploration = Number(explorationRange.value);
  document.getElementById('explorationOut').textContent = explorationRange.value;
  updateHints();
  writeProfile(); render();
};
diversityRange.oninput = () => {
  profile.diversity = Number(diversityRange.value);
  document.getElementById('diversityOut').textContent = diversityRange.value;
  updateHints();
  writeProfile(); render();
};

document.getElementById('settingsToggle').onclick = () => {
  const panel = document.getElementById('settings');
  const open = panel.hasAttribute('hidden');
  if (open) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
  document.getElementById('settingsToggle').setAttribute('aria-expanded', String(open));
};

document.getElementById('tasteToggle').onclick = (event) => {
  state.byTaste = !state.byTaste;
  event.target.setAttribute('aria-pressed', String(state.byTaste));
  render();
};

document.getElementById('downloadProfile').onclick = () => {
  const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'profile.local.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

document.getElementById('resetProfile').onclick = () => {
  try { localStorage.removeItem('afisha-profile'); } catch (error) { /* ignore */ }
  profile = JSON.parse(JSON.stringify(DEFAULT_PROFILE));
  buildSliders();
  render();
};

buildSliders();
// Прямая ссылка на настройки: страница#settings
if (location.hash === '#settings') {
  document.getElementById('settings').removeAttribute('hidden');
  document.getElementById('settingsToggle').setAttribute('aria-expanded', 'true');
  document.getElementById('settingsToggle').textContent = '⚙ Скрыть настройки';
}
render();
</script>
<script type="application/ld+json">${ld}</script>\n</body>
</html>`;
}

