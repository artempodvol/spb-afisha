// Синхронизация реакций из MAX: читает нажатия кнопок под постом и пишет их
// в таблицу feedback, на которой учится персональный скоринг.
//   node feedback-sync.mjs            — забрать новые нажатия
//   node feedback-sync.mjs --simulate — проверить разбор на тестовом обновлении
import { db } from './lib/db.mjs';
import { getUpdates, answerCallback } from './lib/max.mjs';
import { parsePayload } from './lib/feedback.mjs';

const token = process.env.MAX_BOT_TOKEN;
if (!token && !process.argv.includes('--simulate')) {
    console.log('Нет MAX_BOT_TOKEN — нечего синхронизировать.');
    process.exit(0);
}

const markerKey = 'max_updates_marker';

function loadMarker() {
    const row = db.prepare("SELECT value FROM prefs WHERE key = ?").get(markerKey);
    return row ? Number(row.value) : null;
}

function saveMarker(marker) {
    if (!marker) return;
    db.prepare("INSERT INTO prefs (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .run(markerKey, String(marker));
}

function record({ verdict, ids }) {
    const known = new Set(db.prepare('SELECT id FROM events').all().map(row => row.id));
    const statement = db.prepare('INSERT INTO feedback (event_id, verdict, created) VALUES (?, ?, ?)');
    const at = new Date().toISOString();
    let saved = 0;
    for (const id of ids) {
        if (!known.has(id)) continue;
        statement.run(id, verdict, at);
        saved += 1;
    }
    return saved;
}

if (process.argv.includes('--simulate')) {
    const sample = { type: 'message_callback', callback: { callback_id: 'test', payload: 'fb:up:abc123,def456' } };
    console.log('разбор payload:', JSON.stringify(parsePayload(sample.callback.payload)));
    console.log('невалидный payload:', JSON.stringify(parsePayload('fb:up:')));
    process.exit(0);
}

const marker = loadMarker();
const batch = await getUpdates(token, marker);
const updates = batch.updates || [];
saveMarker(batch.marker);

let processed = 0;
for (const update of updates) {
    const callback = update.callback || (update.type === 'message_callback' ? update.callback : null);
    if (!callback?.payload) continue;
    const parsed = parsePayload(callback.payload);
    if (!parsed) continue;
    const saved = record(parsed);
    processed += saved;
    if (callback.callback_id) {
        await answerCallback(token, callback.callback_id,
            parsed.verdict === 'up' ? 'Учли: покажем больше такого' : 'Поняли: такого больше не будет');
    }
    console.log(`${parsed.verdict === 'up' ? '👍' : '👎'} ${saved} событий`);
}

console.log(`Обновлений: ${updates.length}, записано оценок: ${processed}, marker: ${batch.marker}`);
