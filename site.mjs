// Статическая афиша для GitHub Pages: всё, что собрали, по датам.
//   node site.mjs → docs/index.html + docs/events.json
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { db } from './lib/db.mjs';
import { CATEGORY_LABELS } from './lib/candidate.mjs';
import { dedupeEvents } from './lib/dedupe.mjs';
import { isLowQuality, isBare, isOutOfCity } from './lib/quality.mjs';

const now = new Date();
const from = new Date(now.getTime() - 12 * 3600e3).toISOString();
const to = new Date(now.getTime() + 30 * 864e5).toISOString();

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
    openNow: JSON.parse(row.tags || '[]').includes('сейчас'),
}));

// Если сбор в этот раз ничего не дал (чужая сеть, блокировка площадки),
// страница не должна опустеть: подмешиваем прошлый снимок. Но когда свежих
// событий достаточно, показываем только их — иначе страница копит снятые.
const merged = fresh.length >= 20 ? fresh : mergeWithPrevious(fresh, from, to);
const clean = merged.filter(event => !isLowQuality(event) && !isBare(event) && !isOutOfCity(event));
const { events, merged: duplicates } = dedupeEvents(clean);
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
console.log(`docs/index.html: ${events.length} событий`);

function page(items) {
    const data = JSON.stringify(items).replace(/</g, '\\u003c');
    const generated = now.toISOString();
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
<style>
  :root { --bg:#0e1418; --card:#16202a; --ink:#f2ead9; --muted:#8fa6a0; --accent:#2e8f7d; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); overflow-x:hidden;
         font:16px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; }
  header { padding:28px 20px 12px; width:100%; max-width:980px; margin:0 auto; }
  h1 { margin:0 0 4px; font-size:34px; letter-spacing:-0.02em; }
  .sub { color:var(--muted); font-size:15px; }
  .filters { position:sticky; top:0; z-index:5; background:rgba(14,20,24,.94);
             backdrop-filter:blur(8px); border-bottom:1px solid #22303a; }
  .filters > div { width:100%; min-width:0; max-width:980px; margin:0 auto; padding:10px 20px; display:flex;
                   gap:8px; overflow-x:auto; scrollbar-width:none; }
  @media (min-width:720px) { .filters > div { flex-wrap:wrap; overflow-x:visible; } }
  .chip { border:1px solid #2b3a45; background:transparent; color:var(--ink);
          border-radius:999px; padding:7px 13px; font-size:14px; white-space:nowrap; cursor:pointer; }
  .chip[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); }
  input[type=search] { width:100%; margin-top:8px; padding:10px 14px; border-radius:10px;
          border:1px solid #2b3a45; background:#111a21; color:var(--ink); font-size:15px; }
  main { width:100%; min-width:0; max-width:980px; margin:0 auto; padding:16px 20px 60px; }
  .day { margin:26px 0 8px; font-size:14px; text-transform:uppercase; letter-spacing:.08em;
         color:var(--muted); }
  article { background:var(--card); border-radius:14px; padding:16px 18px; margin-bottom:10px; overflow:hidden; }
  .row { display:flex; justify-content:space-between; gap:12px; align-items:baseline; flex-wrap:wrap; }
  h2 { margin:0; font-size:19px; line-height:1.3; min-width:0; overflow-wrap:anywhere; }
  .time { color:var(--ink); font-variant-numeric:tabular-nums; font-size:16px; white-space:nowrap; margin-left:auto; }
  .meta { color:var(--muted); font-size:14px; margin-top:6px; }
  .thumb { float:right; width:88px; height:88px; object-fit:cover; border-radius:10px; margin:0 0 8px 12px; background:#22303a; }
  @media (max-width:520px) { .thumb { width:64px; height:64px; margin-left:8px; } .filters > div { flex-wrap:nowrap; } }
  .badge { display:inline-block; font-size:12px; padding:3px 9px; border-radius:999px;
           border:1px solid #2b3a45; color:var(--muted); margin-right:6px; }
  .links { margin-top:10px; display:flex; gap:14px; flex-wrap:wrap; }
  a { color:#7fd6c2; text-decoration:none; font-size:14px; }
  a:hover { text-decoration:underline; }
  .empty { color:var(--muted); padding:40px 0; }
  footer { color:#5d6f6a; font-size:13px; text-align:center; padding:28px 20px 40px; }
</style>
</head>
<body>
<header>
  <h1>Афиша Петербурга</h1>
  <div class="sub" id="sub"></div>
</header>
<div class="filters">
  <div>
    <button class="chip" data-range="today">Сегодня</button>
    <button class="chip" data-range="week" aria-pressed="true">7 дней</button>
    <button class="chip" data-range="all">Всё</button>
    <button class="chip" data-cat="all" aria-pressed="true">Все категории</button>
  </div>
  <div style="display:block">
    <input type="search" id="q" placeholder="Поиск по названию, месту, адресу">
  </div>
</div>
<main id="list"></main>
<footer>Собрано автоматически. Время и цены — по данным площадок; перед выходом сверяйтесь со ссылкой.<br><a href="https://github.com/artempodvol/spb-afisha">Исходники и правила отбора</a></footer>
<script>
const EVENTS = ${data};
const GENERATED = ${JSON.stringify(generated)};
const CAT_LABELS = ${JSON.stringify(CATEGORY_LABELS)};
const list = document.getElementById('list');
const q = document.getElementById('q');
const state = { range: 'week', cat: 'all', text: '' };

const msk = iso => new Date(iso);
const dayKey = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(d);
const dayLabel = d => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow',
  weekday: 'long', day: 'numeric', month: 'long' }).format(d);
const timeLabel = d => new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow',
  hour: '2-digit', minute: '2-digit' }).format(d);
const money = v => new Intl.NumberFormat('ru-RU').format(v) + ' ₽';

function priceText(e) {
  if (e.free) return 'бесплатно';
  if (e.priceMin == null) return 'цена по ссылке';
  const min = e.priceMin * 2, max = (e.priceMax ?? e.priceMin) * 2;
  return (min === max ? money(min) : money(min) + '–' + money(max)) + ' на двоих';
}

function visible() {
  const now = Date.now();
  const today = dayKey(new Date());
  const week = new Date(now + 7 * 864e5);
  return EVENTS.filter(e => {
    const start = msk(e.start);
    if (state.range === 'today' && dayKey(start) !== today) return false;
    if (state.range === 'week' && start > week) return false;
    if (state.cat !== 'all' && e.category !== state.cat) return false;
    if (state.text) {
      const hay = [e.title, e.venue, e.address, e.categoryLabel].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(state.text)) return false;
    }
    return true;
  });
}

function render() {
  const items = visible();
  const groups = new Map();
  for (const e of items) {
    const key = dayKey(msk(e.start));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  document.getElementById('sub').textContent =
    items.length + ' событий · обновлено ' + new Date(GENERATED).toLocaleString('ru-RU');
  if (!items.length) {
    list.innerHTML = '<div class="empty">Ничего не нашлось. Сбросьте фильтры.</div>';
    return;
  }
  list.innerHTML = [...groups].map(([key, list_]) => {
    const head = '<div class="day">' + dayLabel(msk(list_[0].start)) + '</div>';
    return head + list_.map(e => {
      const when = e.openNow ? 'сейчас'
        : e.finish ? 'до ' + new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' }).format(msk(e.finish))
        : timeLabel(msk(e.start));
      const place = [e.venue, e.address].filter(Boolean).join(', ');
      const thumb = e.image
        ? '<img class="thumb" src="' + esc(e.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display=&#39;none&#39;">'
        : '';
      return '<article>' + thumb +
        '<div class="row"><h2>' + esc(e.title) + '</h2><div class="time">' + esc(when) + '</div></div>' +
        '<div class="meta"><span class="badge">' + esc(e.categoryLabel) + '</span>' +
        (place ? esc(place) + ' · ' : '') + esc(priceText(e)) + '</div>' +
        '<div class="links">' +
        (e.url ? '<a href="' + esc(e.url) + '" target="_blank" rel="noopener">Подробнее</a>' : '') +
        (e.booking ? '<a href="' + esc(e.booking) + '" target="_blank" rel="noopener">Билеты</a>' : '') +
        '<span class="badge">' + esc(e.source) + '</span>' +
        '</div></article>';
    }).join('');
  }).join('');
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"]/g, ch => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[ch]));
}

document.querySelectorAll('[data-range]').forEach(button => button.onclick = () => {
  document.querySelectorAll('[data-range]').forEach(other => other.setAttribute('aria-pressed', 'false'));
  button.setAttribute('aria-pressed', 'true');
  state.range = button.dataset.range; render();
});
const cats = ['all', ...new Set(EVENTS.map(e => e.category))];
const catBar = document.querySelector('[data-cat]').parentElement;
catBar.innerHTML = '';
for (const cat of cats) {
  const button = document.createElement('button');
  button.className = 'chip';
  button.textContent = cat === 'all' ? 'Все категории' : (CAT_LABELS[cat] || cat);
  button.setAttribute('aria-pressed', String(cat === state.cat));
  button.onclick = () => {
    state.cat = cat;
    [...catBar.children].forEach(child => child.setAttribute('aria-pressed', 'false'));
    button.setAttribute('aria-pressed', 'true');
    render();
  };
  catBar.append(button);
}
q.oninput = () => { state.text = q.value.trim().toLowerCase(); render(); };
render();
</script>
</body>
</html>`;
}

