// Сбор событий: запускает все адаптеры, нормализует, геокодит площадки,
// складывает в SQLite и печатает отчёт по источникам. Ни одной LLM-ноды.
import { db, saveEvent, recordCheck, pruneOld, pruneStale } from './lib/db.mjs';
import { normalizeEvent, CATEGORY_LABELS } from './lib/candidate.mjs';
import { geocode } from './lib/geo.mjs';
import { mapLimit } from './lib/http.mjs';
import * as muzcomedy from './sources/muzcomedy.mjs';
import * as avrora from './sources/avrora.mjs';
import * as casalatina from './sources/casalatina.mjs';
import * as kudago from './sources/kudago.mjs';
import * as telegram from './sources/telegram.mjs';

const SOURCES = [
    { name: 'muzcomedy', module: muzcomedy, enabled: true },
    { name: 'avrora', module: avrora, enabled: true },
    { name: 'casalatina', module: casalatina, enabled: true },
    { name: 'kudago', module: kudago, enabled: process.env.KUDAGO !== 'off' },
    { name: 'telegram', module: telegram, enabled: process.env.TELEGRAM !== 'off' },
];

const checked = new Date().toISOString();
const horizonFrom = new Date(Date.now() - 14 * 864e5).toISOString();
const horizonTo = new Date(Date.now() + 30 * 864e5).toISOString();

const report = [];
for (const source of SOURCES.filter(item => item.enabled)) {
    const started = Date.now();
    let raw = [];
    let status = 'ok';
    try {
        raw = await source.module.collect();
    } catch (error) {
        status = error.message || error.name;
    }
    const events = raw.map(normalizeEvent).filter(Boolean)
        .filter(event => event.start >= horizonFrom && event.start <= horizonTo);

    // Геокодим площадку: сначала адрес, при его отсутствии — название.
    await mapLimit(events.filter(event => !event.lat), 3, async event => {
        let place = await geocode(event.address);
        if (!place && event.venue && !/^Санкт-Петербург$/i.test(event.venue)) place = await geocode(event.venue);
        if (place) { event.lat = place.lat; event.lon = place.lon; }
    });

    for (const event of events) saveEvent(event);
    recordCheck(source.name, status, raw.length, events.length, checked);
    report.push({
        source: source.name, status, found: raw.length, kept: events.length,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        categories: [...new Set(events.map(event => event.category))],
    });
}

pruneStale(checked);
pruneOld(horizonFrom);
const total = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
const byCategory = db.prepare(`SELECT category, COUNT(*) AS n FROM events
    WHERE start >= ? GROUP BY category ORDER BY n DESC`).all(checked);
console.log(JSON.stringify({ checked, total, report, byCategory: byCategory.map(row => ({ ...row, label: CATEGORY_LABELS[row.category] })) }, null, 2));
