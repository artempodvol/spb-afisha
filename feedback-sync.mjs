// Синхронизация реакций из MAX: читает нажатия кнопок под постом и пишет их
// в таблицу feedback, на которой учится персональный скоринг.
//   node feedback-sync.mjs            — забрать новые нажатия
//   node feedback-sync.mjs --simulate — проверить разбор на тестовом обновлении
import { getUpdates, answerCallback } from './lib/max.mjs';
import { parsePayload } from './lib/feedback.mjs';
import { applyUpdates, loadMarker } from './lib/feedback-store.mjs';

const token = process.env.MAX_BOT_TOKEN;
if (!token && !process.argv.includes('--simulate')) {
    console.log('Нет MAX_BOT_TOKEN — нечего синхронизировать.');
    process.exit(0);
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

// Оценки и marker — одной транзакцией: упало → marker не сдвинулся.
const result = applyUpdates(updates, { marker: batch.marker });

for (const update of updates) {
    const callback = update.callback || (update.type === 'message_callback' ? update.callback : null);
    if (!callback?.callback_id || !callback.payload) continue;
    const parsed = parsePayload(callback.payload);
    if (!parsed) continue;
    await answerCallback(token, callback.callback_id,
        parsed.verdict === 'up' ? 'Учли: покажем больше такого' : 'Поняли: такого больше не будет');
}

console.log(`Обновлений: ${updates.length}, записано оценок: ${result.applied}, ` +
    `пропущено: ${result.skipped}, повторов: ${result.duplicates}, marker: ${result.marker}`);
