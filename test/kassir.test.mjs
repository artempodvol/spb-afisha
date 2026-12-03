import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../sources/kassir.mjs';

const listing = 'https://spb.kassir.ru/koncert/example';
const concert = {
    '@type': 'Event',
    name: 'Концерт',
    startDate: '2026-12-11T19:00:00+00:00',
    eventStatus: 'https://schema.org/EventScheduled',
};
const html = item => '<script type="application/ld+json">' + JSON.stringify({ '@graph': [item] }) + '</script>';

test('Kassir: время в JSON-LD переводится из московского, отсутствие цены не равно бесплатно', () => {
    const [result] = parse(html(concert), listing);
    assert.equal(result.start, '2026-12-11T16:00:00.000Z');
    assert.equal(result.priceMin, null);
    assert.equal(result.free, false);
});

test('Kassir: отмена и явно распроданные билеты исключаются', () => {
    assert.deepEqual(parse(html({ ...concert, eventStatus: 'https://schema.org/EventCancelled' }), listing), []);
    assert.deepEqual(parse(html({ ...concert, offers: { availability: 'https://schema.org/SoldOut' } }), listing), []);
});
