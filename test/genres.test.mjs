// Тесты жанрового разбора музыки: только явные сигналы, без догадок.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { detectGenres, genreLabel } from '../lib/genres.mjs';

const event = (title, summary = '') => ({ title, summary, tags: [] });

test('рок определяется по слову в названии', () => {
    assert.deepEqual(detectGenres(event('Рок-фестиваль «Осень»')), ['rock']);
    assert.deepEqual(detectGenres(event('Концерт группы', 'Легенды русского рока')), ['rock']);
});

test('рок-опера получает и рок, и классику', () => {
    const genres = detectGenres(event('Рок-опера «Юнона и Авось»', 'Симфонический оркестр'));
    assert.ok(genres.includes('rock'));
    assert.ok(genres.includes('classical'));
});

test('джаз, блюз и электроника различаются', () => {
    assert.deepEqual(detectGenres(event('Джазовый вечер')), ['jazz']);
    assert.deepEqual(detectGenres(event('Блюз-бэнд')), ['blues']);
    assert.deepEqual(detectGenres(event('Техно-вечеринка')), ['electronic']);
});

test('хип-хоп и рэп — один жанр', () => {
    assert.deepEqual(detectGenres(event('Хип-хоп баттл')), ['hiphop']);
    assert.deepEqual(detectGenres(event('Рэп-концерт')), ['hiphop']);
});

test('фолк, авторская песня и орган', () => {
    assert.deepEqual(detectGenres(event('Фолк-фестиваль')), ['folk']);
    assert.deepEqual(detectGenres(event('Вечер авторской песни')), ['bard']);
    assert.deepEqual(detectGenres(event('Органная музыка')), ['organ']);
});

test('без явного жанра список пустой — не выдумываем', () => {
    assert.deepEqual(detectGenres(event('Концерт в филармонии')), []);
    assert.deepEqual(detectGenres(event('Вечер музыки')), []);
    assert.deepEqual(detectGenres({}), []);
});

test('метки жанров на русском', () => {
    assert.equal(genreLabel('rock'), 'Рок');
    assert.equal(genreLabel('hiphop'), 'Хип-хоп');
    assert.equal(genreLabel('unknown'), 'unknown');
});
