// Тесты применения реакций: атомарность, дедупликация, marker. Без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PIPELINE_DATA = mkdtempSync(join(tmpdir(), 'dsh-feedback-'));
const { db } = await import('../lib/db.mjs');
const { applyUpdates, loadMarker } = await import('../lib/feedback-store.mjs');

db.prepare(`INSERT INTO events (id, source, category, title, start, checked, updated)
    VALUES ('evt1', 'test', 'theatre', 'Событие', '2026-12-05T19:00:00Z', 'now', 'now')`).run();

const callback = (id, verdict = 'up') => ({
    type: 'message_callback',
    callback: { callback_id: id, payload: `fb:${verdict}:evt1` },
});

test('оценка записывается и marker сохраняется', () => {
    const result = applyUpdates([callback('cb1')], { marker: 100 });
    assert.equal(result.applied, 1);
    assert.equal(loadMarker(), 100);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback').get().n, 1);
});

test('повторная доставка того же нажатия не дублирует оценку', () => {
    const result = applyUpdates([callback('cb1')], { marker: 101 });
    assert.equal(result.applied, 0);
    assert.equal(result.duplicates, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback').get().n, 1);
    assert.equal(loadMarker(), 101, 'marker двигается даже при дубле');
});

test('новое нажатие добавляет оценку', () => {
    const result = applyUpdates([callback('cb2', 'down')], { marker: 102 });
    assert.equal(result.applied, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback').get().n, 2);
});

test('неизвестный event_id не создаёт оценку, но нажатие помечается обработанным', () => {
    const result = applyUpdates([{
        type: 'message_callback',
        callback: { callback_id: 'cb3', payload: 'fb:up:missing' },
    }], { marker: 103 });
    assert.equal(result.applied, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM feedback').get().n, 2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM processed_callbacks WHERE callback_id = ?').get('cb3').n, 1);
});

test('обновления без callback пропускаются', () => {
    const result = applyUpdates([{ type: 'message_created' }], { marker: 104 });
    assert.equal(result.skipped, 1);
    assert.equal(result.applied, 0);
});
