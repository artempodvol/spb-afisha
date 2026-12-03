// Тесты публикатора: разбор аргументов и журнал отправки. Без сети и без MAX.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs } from '../lib/publish-args.mjs';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

test('--dry-run не требует токена и не идёт в сеть', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-publish-'));
    const file = join(dir, 'digest-2026-12-05-1.txt');
    writeFileSync(file, 'Тестовый выпуск', 'utf8');

    const env = { ...process.env };
    delete env.MAX_BOT_TOKEN;

    const result = spawnSync(process.execPath, ['publish.mjs', file, '--dry-run'], {
        encoding: 'utf8',
        env,
        cwd: process.cwd(),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /часть 1: send/);
});
