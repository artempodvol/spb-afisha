// Сборка выпуска: берём события из базы, отбираем, рендерим, сохраняем в out/.
//   node build.mjs                 — только показать и сохранить
//   node build.mjs --publish       — ещё и отправить в MAX
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { db, savePost } from './lib/db.mjs';
import { select, render, weekWindow } from './lib/digest.mjs';

const now = new Date();
const window = weekWindow(now);
const from = new Date(now.getTime() - 864e5).toISOString();
const to = window.end.toISOString();

const rows = db.prepare('SELECT * FROM events WHERE start >= ? AND start <= ? ORDER BY start').all(from, to);
const events = rows.map(row => ({
    ...row,
    priceMin: row.price_min,
    priceMax: row.price_max,
    tags: JSON.parse(row.tags || '[]'),
    free: Boolean(row.is_free),
}));
const selected = select(events, { limit: Number(process.env.DIGEST_LIMIT || 6), now });

if (!selected.length) {
    console.error('Нет подходящих событий. Сначала: node collect.mjs');
    process.exit(2);
}

const parts = render(selected, { now });
mkdirSync('out', { recursive: true });
const stamp = window.day;
parts.forEach((text, index) => {
    writeFileSync(join('out', `digest-${stamp}-${index + 1}.txt`), text, 'utf8');
    savePost(stamp, index + 1, text);
});
writeFileSync(join('out', `digest-${stamp}.json`), JSON.stringify({ stamp, selected }, null, 2), 'utf8');

console.log(parts.join('\n\n──────\n\n'));
console.error(`\nФайлов: ${parts.length}, символов: ${parts.map(part => part.length).join('/')}, событий: ${selected.length}`);

if (process.argv.includes('--publish')) {
    for (let index = 0; index < parts.length; index++) {
        const result = spawnSync('pwsh', [
            '-NoProfile', '-File', 'Send-MaxWeekendPost.ps1',
            '-TextPath', join('out', `digest-${stamp}-${index + 1}.txt`),
        ], { encoding: 'utf8' });
        if (result.status !== 0) {
            console.error(result.stderr || result.stdout);
            process.exit(1);
        }
        console.error(`Опубликована часть ${index + 1}: ${result.stdout.trim()}`);
    }
}
