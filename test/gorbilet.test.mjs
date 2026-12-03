import { strict as assert } from 'node:assert';
import test from 'node:test';
import { parseAnnouncement } from '../sources/gorbilet.mjs';

const now = new Date('2026-12-03T08:00:00Z');
const post = {
    url: 'https://t.me/gorbilet/13208',
    datetime: '2026-11-30T14:58:01+00:00',
};

test('Горбилет: время сеанса переводится из Москвы, цена берётся из условия билета', () => {
    const [event] = parseAnnouncement({
        ...post, text: '«Щелкунчик» за 400 ₽. Балет. Купить билет — от 400 ₽ • 18 декабря в 19:00',
    }, now);
    assert.equal(event.start, '2026-12-18T16:00:00.000Z');
    assert.equal(event.priceMin, 400);
    assert.equal(event.url, post.url);
});

test('Горбилет: время объявления победителя не становится временем сеанса', () => {
    const events = parseAnnouncement({
        ...post, text: '«Щелкунчик»: разыгрываем два билета на балет. 11 декабря в 13:00 объявим победителя.',
    }, now);
    assert.deepEqual(events, []);
});
