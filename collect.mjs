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
import * as vk from './sources/vk.mjs';
import * as afisha from './sources/afisha.mjs';
import * as artmuza from './sources/artmuza.mjs';
import * as timepad from './sources/timepad.mjs';
import * as telegramExport from './sources/telegram-export.mjs';
import * as telegramDesktop from './sources/telegram-desktop.mjs';
import * as telegramDirect from './sources/telegram-direct.mjs';
import * as kassir from './sources/kassir.mjs';
import * as gorbilet from './sources/gorbilet.mjs';

const SOURCES = [
    { name: 'muzcomedy', module: muzcomedy, enabled: true },
    { name: 'avrora', module: avrora, enabled: true },
    { name: 'casalatina', module: casalatina, enabled: true },
    { name: 'afisha', module: afisha, enabled: process.env.AFISHA !== 'off' },
    { name: 'artmuza', module: artmuza, enabled: process.env.ARTMUZA !== 'off' },
    { name: 'timepad', module: timepad, enabled: Boolean(process.env.TIMEPAD_TOKEN) },
    { name: 'kudago', module: kudago, enabled: process.env.KUDAGO !== 'off' },
    { name: 'telegram', module: telegram, enabled: process.env.TELEGRAM !== 'off' },
    { name: 'telegram-export', module: telegramExport, enabled: true },
    { name: 'telegram-desktop', module: telegramDesktop, enabled: true },
    { name: 'telegram-direct', module: telegramDirect, enabled: process.env.TELEGRAM !== 'off' },
    { name: 'telegram-user', module: { collect: telegramDesktop.collectUserExport }, enabled: process.env.TELEGRAM !== 'off' },
    { name: 'kassir', module: kassir, enabled: process.env.KASSIR !== 'off' },
    { name: 'gorbilet', module: gorbilet, enabled: process.env.GORBILET !== 'off' && process.env.TELEGRAM !== 'off' },
    { name: 'vk', module: vk, enabled: Boolean(process.env.VK_TOKEN) },
];

const SOURCE_TIMEOUT = Number(process.env.SOURCE_TIMEOUT_MS || 120000);
const checked = new Date().toISOString();
const horizonFrom = new Date(Date.now() - 14 * 864e5).toISOString();
const horizonTo = new Date(Date.now() + 30 * 864e5).toISOString();

const report = [];
const requested = process.argv.slice(2);
if (requested.some(name => !SOURCES.some(source => source.name === name && source.enabled))) {
    throw new Error('Указан неизвестный или отключённый источник');
}
for (const source of SOURCES.filter(item => item.enabled && (!requested.length || requested.includes(item.name)))) {
    const started = Date.now();
    let raw = [];
    let status = 'ok';
    try {
        // Жёсткий потолок: один зависший сокет не должен стопорить весь выпуск.
        raw = await Promise.race([
            source.module.collect(),
            new Promise((_, reject) => setTimeout(
                () => reject(new Error(`таймаут источника ${SOURCE_TIMEOUT / 1000} с`)),
                SOURCE_TIMEOUT).unref()),
        ]);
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
        savedSources: [...new Set(events.map(event => event.source))],
    });
}

// Снимаем с афиши только то, что точно исчезло: и только у источников,
// которые в этот раз отдали хоть одно событие.
const savedSources = [...new Set(report.flatMap(row => row.savedSources || []))];
const allSourcesOk = report.every(row => row.status === 'ok');
if (allSourcesOk && savedSources.length) pruneStale(checked, savedSources);
else console.error('Не все источники ответили — устаревшие события не удаляю.');
pruneOld(horizonFrom);
const total = db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
const byCategory = db.prepare(`SELECT category, COUNT(*) AS n FROM events
    WHERE start >= ? GROUP BY category ORDER BY n DESC`).all(checked);
console.log(JSON.stringify({ checked, total, report, byCategory: byCategory.map(row => ({ ...row, label: CATEGORY_LABELS[row.category] })) }, null, 2));
