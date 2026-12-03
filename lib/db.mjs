// Локальное хранилище пайплайна: события, проверки источников, кэш геокодера,
// отметки «нравится/не нравится», готовые выпуски.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Данные держим рядом с кодом: .data/ (переопределяется PIPELINE_DATA).
// Секреты по-прежнему живут в %LOCALAPPDATA%\MaxChatPublisher.
export const dataDirectory = process.env.PIPELINE_DATA || join(process.cwd(), '.data');
mkdirSync(dataDirectory, { recursive: true });
export const db = new DatabaseSync(join(dataDirectory, 'pipeline.sqlite'));

db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        venue TEXT,
        address TEXT,
        lat REAL, lon REAL,
        start TEXT NOT NULL,
        finish TEXT,
        price_min INTEGER,
        price_max INTEGER,
        is_free INTEGER NOT NULL DEFAULT 0,
        url TEXT,
        booking TEXT,
        summary TEXT,
        image TEXT,
        tags TEXT,
        checked TEXT NOT NULL,
        updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_start ON events(start);
    CREATE TABLE IF NOT EXISTS checks (
        source TEXT NOT NULL, checked TEXT NOT NULL,
        status TEXT NOT NULL, found INTEGER NOT NULL, kept INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS places (
        query TEXT PRIMARY KEY, lat REAL, lon REAL, display TEXT, checked TEXT
    );
    CREATE TABLE IF NOT EXISTS feedback (
        event_id TEXT NOT NULL, verdict TEXT NOT NULL, created TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day TEXT NOT NULL, part INTEGER NOT NULL,
        text TEXT NOT NULL, created TEXT NOT NULL, mid TEXT
    );
    CREATE TABLE IF NOT EXISTS prefs (
        key TEXT PRIMARY KEY, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shown (
        event_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (event_id, day)
    );
`);

// Миграция для баз, созданных до появления картинок.
const hasImage = db.prepare("PRAGMA table_info(events)").all().some(column => column.name === 'image');
if (!hasImage) db.exec("ALTER TABLE events ADD COLUMN image TEXT");

export function saveEvent(event) {
    db.prepare(`INSERT INTO events (id, source, category, title, venue, address, lat, lon, start, finish,
            price_min, price_max, is_free, url, booking, summary, image, tags, checked, updated)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            source=excluded.source, category=excluded.category, title=excluded.title,
            venue=excluded.venue, address=excluded.address, lat=excluded.lat, lon=excluded.lon,
            start=excluded.start, finish=excluded.finish, price_min=excluded.price_min,
            price_max=excluded.price_max, is_free=excluded.is_free, url=excluded.url,
            booking=excluded.booking, summary=excluded.summary, image=excluded.image, tags=excluded.tags,
            checked=excluded.checked, updated=excluded.updated`)
        .run(event.id, event.source, event.category, event.title, event.venue ?? null,
            event.address ?? null, event.lat ?? null, event.lon ?? null, event.start,
            event.finish ?? null, event.priceMin ?? null, event.priceMax ?? null,
            event.free ? 1 : 0, event.url ?? null, event.booking ?? null,
            event.summary ?? null, event.image ?? null, JSON.stringify(event.tags ?? []), event.checked, event.checked);
}

export function recordCheck(source, status, found, kept, checked = new Date().toISOString()) {
    db.prepare('INSERT INTO checks VALUES (?, ?, ?, ?, ?)').run(source, checked, status, found, kept);
}

export function pruneOld(keepFrom) {
    db.prepare('DELETE FROM events WHERE start < ?').run(keepFrom);
    db.prepare('DELETE FROM checks WHERE checked < ?').run(new Date(Date.now() - 30 * 864e5).toISOString());
}

// Событие, которого не было в последнем обходе, считается снятым с афиши.
// Удаляем только по тем источникам, которые в этот раз реально что-то отдали:
// иначе один «пустой, но без ошибки» источник выкосил бы всю свою афишу.
export function pruneStale(checked, activeSources) {
    if (!activeSources || !activeSources.length) return;
    const placeholders = activeSources.map(() => '?').join(',');
    db.prepare(`DELETE FROM events WHERE updated < ? AND source IN (${placeholders})`)
        .run(checked, ...activeSources);
}

export function cachedPlace(query) {
    return db.prepare('SELECT * FROM places WHERE query = ?').get(query);
}

export function savePlace(query, place) {
    db.prepare(`INSERT INTO places VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(query) DO UPDATE SET lat=excluded.lat, lon=excluded.lon,
        display=excluded.display, checked=excluded.checked`)
        .run(query, place.lat ?? null, place.lon ?? null, place.display ?? null, new Date().toISOString());
}

export function preferenceScore(category) {
    const row = db.prepare(`SELECT
            SUM(CASE verdict WHEN 'up' THEN 1 WHEN 'down' THEN -1 ELSE 0 END) AS score
        FROM feedback JOIN events ON events.id = feedback.event_id
        WHERE events.category = ?`).get(category);
    return Math.max(-3, Math.min(3, row?.score || 0));
}

export function setEventImage(id, image) {
    db.prepare('UPDATE events SET image = ? WHERE id = ?').run(image, id);
}

export function setEventSummary(id, summary) {
    db.prepare('UPDATE events SET summary = ? WHERE id = ?').run(summary, id);
}

export function savePost(day, part, text) {
    db.prepare('INSERT INTO posts (day, part, text, created) VALUES (?, ?, ?, ?)')
        .run(day, part, text, new Date().toISOString());
}

export function markPublished(day, mid) {
    db.prepare('UPDATE posts SET mid = ? WHERE day = ?').run(mid, day);
}

// Что уже показывали в последние дни: ежедневный выпуск не должен
// перепечатывать одну и ту же афишу.
export function shownRecently(days = 3) {
    const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    return new Set(db.prepare('SELECT DISTINCT event_id FROM shown WHERE day >= ?')
        .all(from).map(row => row.event_id));
}

export function markShown(ids, day) {
    const statement = db.prepare('INSERT OR IGNORE INTO shown (event_id, day) VALUES (?, ?)');
    for (const id of ids) statement.run(id, day);
}
