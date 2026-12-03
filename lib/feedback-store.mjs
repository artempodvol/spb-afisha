// Применение пачки обновлений MAX: оценки и marker пишутся одной транзакцией.
// Если что-то упало — marker не двигается, нажатия не теряются.
import { db } from './db.mjs';
import { parsePayload } from './feedback.mjs';

const MARKER_KEY = 'max_updates_marker';

db.exec(`
    CREATE TABLE IF NOT EXISTS processed_callbacks (
        callback_id TEXT PRIMARY KEY,
        created TEXT NOT NULL
    );
`);

export function loadMarker() {
    const row = db.prepare('SELECT value FROM prefs WHERE key = ?').get(MARKER_KEY);
    return row ? Number(row.value) : null;
}

export function saveMarker(marker) {
    if (!marker) return;
    db.prepare(`INSERT INTO prefs (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
        .run(MARKER_KEY, String(marker));
}

// updates: массив из /updates. Возвращает { applied, skipped, duplicates, marker }.
export function applyUpdates(updates, { marker } = {}) {
    const known = new Set(db.prepare('SELECT id FROM events').all().map(row => row.id));
    const insertFeedback = db.prepare('INSERT INTO feedback (event_id, verdict, created) VALUES (?, ?, ?)');
    const insertProcessed = db.prepare('INSERT OR IGNORE INTO processed_callbacks VALUES (?, ?)');
    const seenProcessed = db.prepare('SELECT 1 FROM processed_callbacks WHERE callback_id = ?');

    let applied = 0;
    let skipped = 0;
    let duplicates = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
        for (const update of updates || []) {
            const callback = update.callback || (update.type === 'message_callback' ? update.callback : null);
            if (!callback?.payload) { skipped += 1; continue; }

            const parsed = parsePayload(callback.payload);
            if (!parsed) { skipped += 1; continue; }

            // Повторная доставка того же нажатия не должна давать вторую оценку.
            if (callback.callback_id && seenProcessed.get(callback.callback_id)) {
                duplicates += 1;
                continue;
            }

            const at = new Date().toISOString();
            for (const id of parsed.ids) {
                if (!known.has(id)) continue;
                insertFeedback.run(id, parsed.verdict, at);
                applied += 1;
            }
            if (callback.callback_id) insertProcessed.run(callback.callback_id, at);
        }
        saveMarker(marker);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }

    return { applied, skipped, duplicates, marker };
}
