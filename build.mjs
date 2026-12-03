// Сборка выпуска: берём события из базы, отбираем, рендерим, сохраняем в out/.
//   node build.mjs — только показать и сохранить
// Отправку делает publish.mjs (его вызывает run-daily.ps1).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, savePost, shownRecently } from './lib/db.mjs';
import { select, render, weekWindow } from './lib/digest.mjs';

const now = new Date();
const window = weekWindow(now);
const from = new Date(now.getTime() - 864e5).toISOString();
const to = window.end.toISOString();

const rows = db.prepare('SELECT * FROM events WHERE start >= ? AND start <= ? ORDER BY start').all(from, to);
const events = rows.map(row => ({
    ...row,
    priceMin: row.price_min,
    priceMax: row.price_max,
    tags: JSON.parse(row.tags || '[]'),
    free: Boolean(row.is_free),
}));

const recent = shownRecently(Number(process.env.DIGEST_MEMORY_DAYS || 3));
const selected = select(events, { limit: Number(process.env.DIGEST_LIMIT || 6), now, recent });

// У части источников нет картинки или описания — добираем из og-разметки.
const { ogMeta } = await import('./lib/photo.mjs');
const { setEventImage, setEventSummary } = await import('./lib/db.mjs');
for (const event of selected) {
    if (event.image && event.summary) continue;
    const meta = await ogMeta(event.url);
    if (!event.image && meta.image) { event.image = meta.image; setEventImage(event.id, meta.image); }
    if (!event.summary && meta.description) { event.summary = meta.description; setEventSummary(event.id, meta.description); }
}

if (!selected.length) {
    console.error('Нет подходящих событий. Сначала: node collect.mjs');
    process.exit(2);
}

// Еда рядом: один запрос в Overpass на все площадки, дальше — кэш.
try {
    const { findFood } = await import('./lib/food.mjs');
    const food = await findFood(selected.map(event => ({ id: event.id, lat: event.lat, lon: event.lon })));
    for (const event of selected) {
        const place = food.get(event.id);
        if (place) event.food = place;
    }
} catch (error) {
    console.error('Еда рядом не подтянулась:', error.message);
}

const parts = render(selected, { now });
mkdirSync('out', { recursive: true });
const stamp = window.day;
parts.forEach((text, index) => {
    writeFileSync(join('out', `digest-${stamp}-${index + 1}.txt`), text, 'utf8');
    savePost(stamp, index + 1, text);
});
writeFileSync(join('out', `digest-${stamp}.json`), JSON.stringify({ stamp, selected }, null, 2), 'utf8');

console.log(parts.join('\n\n──────\n\n'));
console.error(`\nФайлов: ${parts.length}, символов: ${parts.map(part => part.length).join('/')}, событий: ${selected.length}`);
