// Тесты журнала отправки: план действий, пропуск отправленного, блокировка
// неизвестного результата. Без сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.chdir(mkdtempSync(join(tmpdir(), 'dsh-journal-')));
const { mkdirSync } = await import('node:fs');
mkdirSync('out', { recursive: true });

const { createJournal, saveJournal, loadJournal, markPart, planActions, summarize, journalPath } =
    await import('../lib/journal.mjs');

test('новый журнал: все части к отправке', () => {
    const journal = createJournal('2026-12-05', '-100', ['a.txt', 'b.txt']);
    assert.deepEqual(planActions(journal).map(item => item.action), ['send', 'send']);
    assert.equal(summarize(journal).pending, 2);
});

test('отправленная часть пропускается при повторе', () => {
    const journal = createJournal('2026-12-05', '-100', ['a.txt', 'b.txt']);
    markPart(journal, 0, 'sent', { mid: 'mid.1' });
    const plan = planActions(journal);
    assert.equal(plan[0].action, 'skip');
    assert.equal(plan[1].action, 'send');
});

test('неизвестный результат блокирует повтор без флага', () => {
    const journal = createJournal('2026-12-05', '-100', ['a.txt', 'b.txt']);
    markPart(journal, 0, 'unknown', { error: 'timeout' });
    assert.equal(planActions(journal)[0].action, 'blocked');
    assert.equal(planActions(journal, { retryUnknown: true })[0].action, 'send');
});

test('ошибка MAX (не сеть) считается failed и повторяется', () => {
    const journal = createJournal('2026-12-05', '-100', ['a.txt']);
    markPart(journal, 0, 'failed', { error: 'HTTP 500' });
    assert.equal(planActions(journal)[0].action, 'send');
});

test('журнал сохраняется и читается с диска', () => {
    const journal = createJournal('2026-12-06', '-100', ['a.txt']);
    markPart(journal, 0, 'sent', { mid: 'mid.9' });
    saveJournal(journal);
    const restored = loadJournal('2026-12-06');
    assert.equal(restored.parts[0].status, 'sent');
    assert.equal(restored.parts[0].mid, 'mid.9');
    assert.match(journalPath('2026-12-06'), /journal-2026-12-06\.json$/);
});
