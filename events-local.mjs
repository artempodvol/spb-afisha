import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const directory = join(process.env.LOCALAPPDATA || process.cwd(), 'MaxChatPublisher');
mkdirSync(directory, { recursive: true });
const db = new DatabaseSync(join(directory, 'events.sqlite'));
db.exec(`
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, payload TEXT NOT NULL,
        seen TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS checks (
        source TEXT NOT NULL, checked TEXT NOT NULL, status TEXT NOT NULL, count INTEGER NOT NULL
    );
`);
const [, , command = 'scan', id, vote] = process.argv;
if (command === 'rate') {
    if (!['up', 'down', 'clear'].includes(vote)) throw Error('Usage: rate ID up|down|clear');
    const changed = db.prepare('UPDATE events SET rating=? WHERE id=?')
        .run({ up: 1, down: -1, clear: 0 }[vote], id);
    if (!changed.changes) throw Error('Unknown event ID');
    console.log('Rating saved.');
    process.exit(0);
}
if (command !== 'scan') throw Error('Usage: scan | rate ID up|down|clear');

const now = new Date();
const checked = now.toISOString();
const moscow = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
});
const today = moscow.format(now);
const end = new Date(today + 'T12:00:00+03:00');
end.setUTCDate(end.getUTCDate() + (7 - end.getUTCDay()) % 7);
const sunday = moscow.format(end);
const months = 'january february march april may june july august september october november december'.split(' ');
const decode = value => value.replace(/<[^>]*>/g, '').replace(/&(?:amp|nbsp|quot|laquo|raquo);/g,
    entity => ({ '&amp;': '&', '&nbsp;': ' ', '&quot;': '"', '&laquo;': '«', '&raquo;': '»' })[entity])
    .replace(/\s+/g, ' ').trim();

function theatre(html, source) {
    const rows = [...html.matchAll(/<div class="title"><a href="(\/playbill\/playbill\/(\d{4})\/([a-z]+)\/(\d{1,2})\/[^"]+)">([^<]+)<\/a><\/div>/gi)];
    return rows.flatMap((row, index) => {
        const [raw, path, year, month, day, title] = row;
        const monthNumber = months.indexOf(month) + 1;
        const prefix = html.slice(Math.max(0, row.index - 550), row.index);
        const time = [...prefix.matchAll(/class="spec_day">[^<]*?(\d{1,2}:\d{2})</g)].at(-1)?.[1];
        if (!time || !monthNumber) return [];
        const after = html.slice(row.index + raw.length, rows[index + 1]?.index ?? row.index + 2200);
        const booking = after.match(/href="(\/\/tickets\.muzcomedy\.ru\/ru\/performance\/\d+\/)"/)?.[1];
        return [{
            title: decode(title), venue: 'Театр музыкальной комедии',
            start: `${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}T${time.padStart(5, '0')}:00+03:00`,
            url: new URL(path, source).href,
            booking: booking ? new URL(booking, source).href : null,
        }];
    });
}

function cinema(html, source) {
    const rows = [];
    function visit(node) {
        if (!node || typeof node !== 'object') return;
        if ((node['@type'] === 'ScreeningEvent' || node['@type'] === 'Event')
            && node.startDate && node.workPresented?.name) {
            rows.push({
                title: node.workPresented.name, venue: node.location?.name || 'Аврора',
                start: node.startDate, url: source, booking: null,
                pricePerPerson: node.offers?.priceCurrency === 'RUB' && Number(node.offers.price) > 0
                    ? Number(node.offers.price) : null,
            });
        }
        Object.values(node).forEach(visit);
    }
    for (const [, json] of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
        try { visit(JSON.parse(json)); } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
        }
    }
    return rows;
}

async function danceParties(html, source) {
    const russianMonths = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
    const links = [...new Set([...html.matchAll(/href="(parties\/[a-z-]+)"[^>]*>[^<]+<\/a>/gi)]
        .map(match => new URL('/' + match[1], source).href))].slice(0, 8);
    const pages = await Promise.allSettled(links.map(async url => {
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw Error('HTTP ' + response.status);
        const page = await response.text();
        const heading = page.match(/<h1\b[^>]*>([^<]+)<\/h1>/i);
        if (!heading) return null;
        const body = decode(page.slice(heading.index + heading[0].length).split('Вернуться к списку вечеринок')[0]);
        const date = heading[1].match(/(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/iu);
        const time = body.match(/(?:[сc]\s+)(\d{2}:\d{2})\s+до\s+(\d{2}:\d{2})/iu);
        const month = russianMonths.indexOf(date?.[2]?.toLowerCase()) + 1;
        if (!month || !time) return null;
        const candidateDates = [Number(today.slice(0, 4)), Number(sunday.slice(0, 4))]
            .filter(year => !date[3] || year === Number(date[3]))
            .map(year => `${year}-${String(month).padStart(2, '0')}-${date[1].padStart(2, '0')}`);
        const day = candidateDates.find(value => value >= today && value <= sunday);
        if (!day) return null;
        const price = body.match(/Стоимость\s*[:–-]?\s*(\d+)\s*(?:р\.?|₽)/iu);
        return {
            title: decode(heading[1]).replace(/\s+\d{1,2}\s+[а-яё]+(?:\s+\d{4})?!?$/iu, ''),
            venue: 'Casa Latina', start: `${day}T${time[1]}:00+03:00`, endLocalTime: time[2],
            url, booking: null, pricePerPerson: price ? Number(price[1]) : null,
            yearInferred: !date[3],
        };
    }));
    return pages.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
}

const sources = [
    { name: 'Театр музыкальной комедии', category: 'театр', url: 'https://muzcomedy.ru/playbill/', parse: theatre },
    { name: 'Аврора, официальный сайт', category: 'кино', url: 'https://avrora.spb.ru/', widget: /kinowidget/ },
    { name: 'Аврора, Бюро Культуры', category: 'кино', url: 'https://burocultura.ru/cinemas/avrora', parse: cinema },
    { name: 'Casa Latina', category: 'танцы', url: 'https://casalatindance.com/schedule/', widget: /fitbase-widget/ },
    { name: 'Casa Latina, вечеринки', category: 'танцы', url: 'https://casalatindance.com/parties/', parse: danceParties },
];
async function scan(source) {
    try {
        const http = await fetch(source.url, { signal: AbortSignal.timeout(15000) });
        if (!http.ok) return { source, status: 'HTTP ' + http.status, rows: [] };
        const html = await http.text();
        if (!source.parse) return {
            source, status: source.widget.test(html) ? 'расписание в JS-виджете' : 'расписание не найдено', rows: [],
        };
        const rows = (await source.parse(html, source.url)).filter(row => Number.isFinite(Date.parse(row.start)));
        return { source, status: rows.length ? 'ok' : 'структурированные сеансы не найдены', rows };
    } catch (error) {
        return { source, status: error.cause?.code || error.name, rows: [] };
    }
}

const results = await Promise.all(sources.map(scan));
const record = db.prepare('INSERT INTO checks VALUES (?, ?, ?, ?)');
const save = db.prepare(`INSERT INTO events(id, category, payload, seen) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET category=excluded.category, payload=excluded.payload, seen=excluded.seen`);
const current = new Map();
db.exec('BEGIN IMMEDIATE');
try {
    for (const { source, status, rows } of results) {
        record.run(source.name, checked, status, rows.length);
        for (const row of rows) {
            row.start = new Date(row.start).toISOString();
            const key = [row.venue, row.title, row.start].map(value => value.toLocaleLowerCase('ru')).join('|');
            const eventId = createHash('sha256').update(key).digest('hex').slice(0, 16);
            const event = { ...row, id: eventId, category: source.category, source: source.name,
                checked, twoSeats: null, route: null, food: null };
            current.set(eventId, event);
            save.run(eventId, source.category, JSON.stringify(event), checked);
        }
    }
    db.exec('COMMIT');
} catch (error) {
    db.exec('ROLLBACK');
    throw error;
}

const preferences = new Map(db.prepare('SELECT category, SUM(rating) AS score FROM events GROUP BY category')
    .all().map(row => [row.category, Math.max(-3, Math.min(3, row.score))]));
const eligible = [...current.values()].filter(event => {
    const start = new Date(event.start);
    const date = moscow.format(start);
    const weekday = new Date(date + 'T12:00:00+03:00').getUTCDay();
    const earliest = weekday > 0 && weekday < 6 ? '18:15' : '11:00';
    const localClock = start.toLocaleTimeString('en-GB', {
        timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit',
    });
    return start > now && date <= sunday && localClock >= earliest;
}).sort((a, b) => (preferences.get(b.category) || 0) - (preferences.get(a.category) || 0)
    || a.start.localeCompare(b.start));
const selected = [];
const counts = new Map();
while (eligible.length && selected.length < 8) {
    const minimum = Math.min(...eligible.map(event => counts.get(event.category) || 0));
    const index = eligible.findIndex(event => (counts.get(event.category) || 0) === minimum);
    const [event] = eligible.splice(index, 1);
    selected.push(event);
    counts.set(event.category, minimum + 1);
    for (let i = eligible.length - 1; i >= 0; i--) {
        if (eligible[i].venue === event.venue && eligible[i].title === event.title) eligible.splice(i, 1);
    }
}
console.log(JSON.stringify({ date: today, through: sunday, checked,
    sources: results.map(({ source, status, rows }) => ({ name: source.name, url: source.url, status, slots: rows.length })),
    candidates: selected,
}, null, 2));
