// Тесты публикатора: разбор аргументов и журнал отправки. Без сети и без MAX.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs } from '../lib/publish-args.mjs';

test('без --image первый файл не теряется', () => {
    const parsed = parseArgs(['node', 'publish.mjs', 'out/digest-1.txt']);
    assert.deepEqual(parsed.textPaths, ['out/digest-1.txt']);
    assert.equal(parsed.imagePath, null);
});

test('несколько частей без картинки сохраняют порядок', () => {
    const parsed = parseArgs(['node', 'publish.mjs', 'out/a.txt', 'out/b.txt']);
    assert.deepEqual(parsed.textPaths, ['out/a.txt', 'out/b.txt']);
});

test('с --image картинка не попадает в текстовые файлы', () => {
    const parsed = parseArgs(['node', 'publish.mjs', 'out/a.txt', 'out/b.txt', '--image', 'out/p.png']);
    assert.deepEqual(parsed.textPaths, ['out/a.txt', 'out/b.txt']);
    assert.equal(parsed.imagePath, 'out/p.png');
});

test('--image в середине аргументов', () => {
    const parsed = parseArgs(['node', 'publish.mjs', 'out/a.txt', '--image', 'out/p.png', 'out/b.txt']);
    assert.deepEqual(parsed.textPaths, ['out/a.txt', 'out/b.txt']);
    assert.equal(parsed.imagePath, 'out/p.png');
});

test('флаги распознаются и не считаются файлами', () => {
    const parsed = parseArgs(['node', 'publish.mjs', '--retry-unknown', '--dry-run', 'out/a.txt']);
    assert.equal(parsed.retryUnknown, true);
    assert.equal(parsed.dryRun, true);
    assert.deepEqual(parsed.textPaths, ['out/a.txt']);
});
