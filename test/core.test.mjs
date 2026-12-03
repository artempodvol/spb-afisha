// Тесты ядра: дедупликация, фильтры качества, разбор постов, скоринг.
// Запуск: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Своя база во временной папке: тесты не должны трогать рабочую .data.
process.env.PIPELINE_DATA = mkdtempSync(join(tmpdir(), 'dsh-core-'));

const { dedupeEvents, isDuplicate, titleSimilarity, normalizeTitle } = await import('../lib/dedupe.mjs');
const { isLowQuality, isBare, isOutOfCity } = await import('../lib/quality.mjs');
const { eventFromPost, extractDetails } = await import('../lib/postevent.mjs');
const { scoreEvent } = await import('../lib/score.mjs');

const at = (iso, extra = {}) => ({
    id: extra.id || iso + (extra.title || ''),
    title: 'Событие',
    category: 'theatre',
    source: 'Театр музыкальной комедии',
    start: iso,
    venue: 'Театр',
    priceMin: 1000,
    priceMax: 1000,
    free: false,
    ...extra,
});

test('нормализация названия убирает шумовые слова', () => {
    assert.equal(normalizeTitle('Премьера спектакля «Два капитана»'), 'два капитана');
});

test('похожие названия одного события совпадают', () => {
    assert.ok(titleSimilarity('Дива', 'Премьера фэнтези-драмы «Дива» в «Авроре»') > 0.7);
    assert.ok(titleSimilarity('Два капитана', 'Граф Люксембург') < 0.2);
});

test('дубль в один день из разных источников склеивается', () => {
    const first = at('2026-12-05T19:00:00+03:00', { title: 'Дива', source: 'Аврора' });
    const second = at('2026-12-05T19:30:00+03:00', { title: 'Дива (премьера)', source: 'KudaGo' });
    assert.ok(isDuplicate(first, second));
    const { events, merged } = dedupeEvents([first, second]);
    assert.equal(events.length, 1);
    assert.equal(merged, 1);
});

test('один и тот же спектакль в разные дни — не дубль', () => {
    const first = at('2026-12-05T19:00:00+03:00', { title: 'Два капитана' });
    const second = at('2026-12-06T19:00:00+03:00', { title: 'Два капитана' });
    assert.equal(isDuplicate(first, second), false);
});

test('разные площадки в один день не склеиваются', () => {
    const first = at('2026-12-05T19:00:00+03:00', { title: 'Концерт', venue: 'Зал А' });
    const second = at('2026-12-05T19:00:00+03:00', { title: 'Концерт', venue: 'Зал Б' });
    assert.equal(isDuplicate(first, second), false);
});

test('сеансы одного источника в один день склеиваются', () => {
    const first = at('2026-12-05T12:00:00+03:00', { title: 'Выставка стекла', source: 'Timepad' });
    const second = at('2026-12-05T12:30:00+03:00', { title: 'Выставка стекла', source: 'Timepad' });
    assert.equal(isDuplicate(first, second), true);
});

test('многодневная выставка склеивается в диапазон', () => {
    const first = at('2026-12-05T12:00:00+03:00', {
        title: 'Выставка стекла', source: 'Timepad', finish: '2026-12-05T20:00:00+03:00',
    });
    const second = at('2026-12-07T12:00:00+03:00', {
        title: 'Выставка стекла', source: 'Timepad', finish: '2026-12-07T20:00:00+03:00',
    });
    const { events } = dedupeEvents([first, second]);
    assert.equal(events.length, 1);
    assert.equal(events[0].finish, '2026-12-07T20:00:00+03:00');
});

test('фильтр качества ловит расписания, курорты и призывы о помощи', () => {
    assert.equal(isLowQuality({ title: 'Расписание бесплатных экскурсий с 30 ноября' }), true);
    assert.equal(isLowQuality({ title: 'Парк Альпак', address: 'курорт Охта Парк' }), true);
    assert.equal(isLowQuality({ title: 'В Стрельне принимают гуманитарную помощь' }), true);
    assert.equal(isLowQuality({ title: 'Экскурсии' }), true);
    assert.equal(isLowQuality({ title: 'Выставка Елены Ипатовой «Хрупкость жизни»' }), false);
});

test('событие вне города отсекается, Пушкин остаётся', () => {
    assert.equal(isOutOfCity({ address: 'Ленинградская обл., пос. Мичуринское' }), true);
    assert.equal(isOutOfCity({ address: 'г. Пушкин, ул. Ленинградская, д. 36' }), false);
    assert.equal(isOutOfCity({ address: 'Санкт-Петербург, Невский пр., 60' }), false);
});

test('пустая карточка считается бесполезной', () => {
    assert.equal(isBare({ title: 'X' }), true);
    assert.equal(isBare({ title: 'X', priceMin: 500 }), false);
});

test('из текста поста достаются дата, цена, адрес и площадка', () => {
    const event = eventFromPost(
        'Санкт-Петербург, 5 декабря в 19:00. Место: Дом культуры. Адрес: ул. Литейный, 10. Стоимость: 800 ₽. Билеты: https://example.com/t',
        { source: 'VK', url: 'https://vk.com/wall-1_2' },
    );
    assert.ok(event);
    assert.equal(event.start, '2026-12-05T16:00:00.000Z');
    assert.equal(event.priceMin, 800);
    assert.match(event.address, /Литейный, 10/);
    assert.equal(event.venue, 'Дом культуры');
    assert.equal(event.booking, 'https://example.com/t');
});

test('пост без города не превращается в событие', () => {
    assert.equal(eventFromPost('5 декабря в 19:00 концерт', { source: 'VK' }), null);
});

test('бесплатное событие распознаётся', () => {
    const details = extractDetails('Санкт-Петербург, 6 декабря, вход свободный');
    assert.equal(details.free, true);
    assert.equal(details.price, null);
});

test('скоринг учитывает профиль категорий', () => {
    const event = at('2026-12-05T19:00:00+03:00', { category: 'dance', priceMin: 600, priceMax: 600 });
    const profile = { categories: { dance: 10 }, sources: { 'Театр музыкальной комедии': 1 }, budget: { preferred: 2000, max: 3000 }, travel: { comfort: 45, max: 90 } };
    const high = scoreEvent(event, { profile, minutes: 20 });
    const low = scoreEvent(event, { profile: { ...profile, categories: { dance: 1 } }, minutes: 20 });
    assert.ok(high.score > low.score);
});

test('дорогое событие получает минус', () => {
    const cheap = at('2026-12-05T19:00:00+03:00', { priceMin: 500, priceMax: 500 });
    const pricey = at('2026-12-05T19:00:00+03:00', { priceMin: 4000, priceMax: 4000 });
    const profile = { categories: { theatre: 5 }, sources: {}, budget: { preferred: 2000, max: 3000 }, travel: {} };
    assert.ok(scoreEvent(cheap, { profile, minutes: 20 }).score > scoreEvent(pricey, { profile, minutes: 20 }).score);
});
