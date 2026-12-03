// Тесты оценки события: контракт, оба представления полей, критерии, границы.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { rateEvent } from '../lib/event-rating.mjs';

const base = {
    title: 'Событие',
    category: 'dance',
    source: 'Яндекс Афиша',
    start: '2026-12-05T19:00:00+03:00', // суббота
    venue: 'Зал',
    address: 'Санкт-Петербург, ул. Литейный, 10',
    priceMin: 800,
    priceMax: 800,
    free: false,
    url: 'https://example.com/event',
    image: 'https://example.com/p.jpg',
    summary: 'Подробное описание события длиной больше восьмидесяти символов, чтобы прошёл критерий полноты карточки.',
};

// Строка из site.mjs: другие имена полей.
const siteRow = {
    title: 'Событие',
    category: 'dance',
    categoryLabel: 'Танцы',
    source: 'Яндекс Афиша',
    start: '2026-12-05T19:00:00+03:00',
    venue: 'Зал',
    address: 'Санкт-Петербург, ул. Литейный, 10',
    price_min: 800,
    price_max: 800,
    is_free: 0,
    url: 'https://example.com/event',
    image: 'https://example.com/p.jpg',
    summary: base.summary,
    tags: [],
    openNow: false,
};

test('контракт: score — число 0..10, criteria — объект', () => {
    const result = rateEvent(base);
    assert.equal(typeof result.score, 'number');
    assert.ok(result.score >= 0 && result.score <= 10);
    assert.equal(typeof result.criteria, 'object');
    for (const key of ['interests', 'budget', 'completeness', 'timing', 'promo']) {
        assert.ok(result.criteria[key], `нет критерия ${key}`);
        assert.equal(typeof result.criteria[key].points, 'number');
        assert.equal(typeof result.criteria[key].max, 'number');
        assert.ok(result.criteria[key].points <= result.criteria[key].max);
    }
});

test('оба представления полей дают одинаковый score', () => {
    assert.equal(rateEvent(base).score, rateEvent(siteRow).score);
});

test('бесплатное событие выигрывает у дорогого по бюджету', () => {
    const free = rateEvent({ ...base, free: true, priceMin: 0, priceMax: 0 });
    const expensive = rateEvent({ ...base, priceMin: 4000, priceMax: 4000 });
    assert.ok(free.criteria.budget.points > expensive.criteria.budget.points);
    assert.equal(free.criteria.budget.points, 2);
});

test('цена не указана — нейтральный балл, а не максимум', () => {
    const unknown = rateEvent({ ...base, priceMin: null, priceMax: null });
    assert.equal(unknown.criteria.budget.points, 1);
    assert.match(unknown.criteria.budget.note, /не указана/);
});

test('интересы пары: танцы ценятся выше лекции', () => {
    const dance = rateEvent(base);
    const lecture = rateEvent({ ...base, category: 'lecture' });
    assert.ok(dance.criteria.interests.points > lecture.criteria.interests.points);
});

test('будний день: 19:00 удобнее, чем 17:00', () => {
    const late = rateEvent({ ...base, start: '2026-12-04T19:00:00+03:00' });
    const early = rateEvent({ ...base, start: '2026-12-04T17:00:00+03:00' });
    assert.ok(late.criteria.timing.points > early.criteria.timing.points);
});

test('выходной: до 11:00 менее удобно', () => {
    const morning = rateEvent({ ...base, start: '2026-12-05T10:00:00+03:00' });
    const noon = rateEvent({ ...base, start: '2026-12-05T12:00:00+03:00' });
    assert.ok(noon.criteria.timing.points > morning.criteria.timing.points);
});

test('«открыто сейчас» повышает удобство', () => {
    const open = rateEvent({ ...base, openNow: true });
    const normal = rateEvent(base);
    assert.ok(open.criteria.timing.points > normal.criteria.timing.points);
});

test('акция учитывается только при явных данных', () => {
    const plain = rateEvent(base);
    const promoTrue = rateEvent({ ...base, promo: true });
    const discount = rateEvent({ ...base, discountPercent: 50 });
    const textMentionsDiscount = rateEvent({ ...base, summary: `${base.summary} Скидка по промокоду!` });

    assert.equal(plain.criteria.promo.points, 0);
    assert.ok(promoTrue.criteria.promo.points > 0);
    assert.ok(discount.criteria.promo.points > promoTrue.criteria.promo.points);
    assert.equal(textMentionsDiscount.criteria.promo.points, 0, 'текст про скидку не считается');
});

test('старая цена выше текущей — акция подтверждена', () => {
    const result = rateEvent({ ...base, oldPrice: 1600, priceMin: 800 });
    assert.ok(result.criteria.promo.points > 0);
});

test('наличие билетной ссылки не увеличивает score', () => {
    const withoutBooking = rateEvent(base);
    const withBooking = rateEvent({ ...base, booking: 'https://tickets.example.com/1' });
    assert.equal(withBooking.score, withoutBooking.score);
});

test('пустые и битые данные не бросают исключение', () => {
    for (const input of [null, undefined, {}, { start: 'не дата' }]) {
        const result = rateEvent(input);
        assert.equal(typeof result.score, 'number');
        assert.ok(result.score >= 0 && result.score <= 10);
    }
    assert.equal(rateEvent(null).score, 0);
});

test('score никогда не выходит за границы', () => {
    const maximal = rateEvent({
        ...base, free: true, promo: true, openNow: true,
        summary: 'x'.repeat(400),
    });
    const minimal = rateEvent({ title: 'x', category: 'lecture', start: null });
    assert.ok(maximal.score <= 10);
    assert.ok(minimal.score >= 0);
    assert.ok(maximal.score > minimal.score);
});
