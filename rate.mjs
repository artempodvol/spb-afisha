// Лайки и дизлайки событий — то, на чём учится персональный скоринг.
//   node rate.mjs list [--days 7] [--limit 30]
//   node rate.mjs up 3 | down 5 | clear 3     (номера из list)
//   node rate.mjs liked                       (что уже оценено)
import { db } from './lib/db.mjs';
import { CATEGORY_LABELS } from './lib/candidate.mjs';
import { formatDate, formatTime } from './lib/text.mjs';

const args = process.argv.slice(2);
const command = args[0] || 'list';

const rows = db.prepare(`
    SELECT e.id, e.title, e.category, e.source, e.start, e.price_min, e.is_free,
           e.venue, (SELECT verdict FROM feedback f WHERE f.event_id = e.id ORDER BY created DESC LIMIT 1) AS verdict
    FROM events e
    WHERE e.start >= ?
    ORDER BY e.start
`).all(new Date(Date.now() - 12 * 3600e3).toISOString());

function list() {
    const days = Number(args[args.indexOf('--days') + 1]) || 7;
    const limit = Number(args[args.indexOf('--limit') + 1]) || 30;
    const until = Date.now() + days * 864e5;
    const visible = rows.filter(row => Date.parse(row.start) <= until);

    if (!visible.length) { console.log('Нечего оценивать: в базе нет будущих событий.'); return; }

    console.log(`События на ${days} дн. (${visible.length}), оценивать: node rate.mjs up <номер>\n`);
    visible.slice(0, limit).forEach((row, index) => {
        const mark = row.verdict === 'up' ? '👍' : row.verdict === 'down' ? '👎' : '  ';
        const price = row.is_free ? 'бесплатно' : row.price_min ? `${row.price_min} ₽` : 'цена?';
        console.log(`${String(index + 1).padStart(2)}. ${mark} ${formatDate(row.start)}, ${formatTime(row.start)} · ` +
            `${CATEGORY_LABELS[row.category]} · ${row.title.slice(0, 60)} · ${price} · ${row.source}`);
    });
    globalThis.__visible = visible;
}

function rate(verdict) {
    list();
    const visible = globalThis.__visible;
    const numbers = args.slice(1).filter(arg => /^\d+$/.test(arg)).map(Number);
    if (!numbers.length) { console.log('\nУкажите номера: node rate.mjs up 3 5 8'); return; }

    const statement = db.prepare('INSERT INTO feedback (event_id, verdict, created) VALUES (?, ?, ?)');
    for (const number of numbers) {
        const row = visible[number - 1];
        if (!row) { console.log(`Нет события №${number}`); continue; }
        statement.run(row.id, verdict, new Date().toISOString());
        console.log(`${verdict === 'up' ? '👍' : verdict === 'down' ? '👎' : '↩️'} ${row.title.slice(0, 60)}`);
    }
    console.log('\nПересобрать выпуск: node build.mjs (SCORE_DEBUG=1 — с расшифровкой)');
}

function liked() {
    const rated = db.prepare(`
        SELECT e.title, e.category, f.verdict, f.created
        FROM feedback f JOIN events e ON e.id = f.event_id
        ORDER BY f.created DESC LIMIT 40
    `).all();
    if (!rated.length) { console.log('Оценок пока нет.'); return; }
    for (const row of rated) {
        const mark = row.verdict === 'up' ? '👍' : row.verdict === 'down' ? '👎' : '·';
        console.log(`${mark} ${CATEGORY_LABELS[row.category] || row.category} · ${row.title.slice(0, 70)}`);
    }
}

if (command === 'list') list();
else if (command === 'liked') liked();
else if (['up', 'down', 'clear'].includes(command)) rate(command);
else console.log('Команды: list | up N | down N | clear N | liked');
