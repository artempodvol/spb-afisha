// Тесты импорта и обратной связи: экспорт Telegram Desktop и payload кнопок.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import { parsePayload } from '../lib/feedback.mjs';

process.env.TELEGRAM_DESKTOP_JSON = fileURLToPath(new URL('./fixtures/telegram-result.json', import.meta.url));
const { collect } = await import('../sources/telegram-desktop.mjs');

test('экспорт Telegram Desktop превращается в события', async () => {
    const events = await collect();
    assert.equal(events.length, 2);
    const concert = events.find(event => event.category === 'concert');
    assert.ok(concert);
    assert.equal(concert.priceMin, 900);
    assert.match(concert.address, /Литейный, 10/);
    assert.equal(concert.title, 'Концерт «Зима» в Доме культуры.');
    assert.match(concert.url, /^https:\/\/t\.me\/test_afisha\/1$/);
});

test('бесплатное событие из экспорта распознаётся', async () => {
    const events = await collect();
    const free = events.find(event => event.free);
    assert.ok(free);
    assert.match(free.address, /Фонтанки/);
});

test('payload кнопки разбирается', () => {
    assert.deepEqual(parsePayload('fb:up:aaa,bbb'), { verdict: 'up', ids: ['aaa', 'bbb'] });
    assert.deepEqual(parsePayload('fb:down:aaa'), { verdict: 'down', ids: ['aaa'] });
    assert.equal(parsePayload('fb:up:'), null);
    assert.equal(parsePayload('что-то другое'), null);
    assert.equal(parsePayload(null), null);
});
