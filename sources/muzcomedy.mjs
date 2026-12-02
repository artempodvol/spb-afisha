// Театр музыкальной комедии: репертуарная сетка, точные сеансы.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';

const months = 'january february march april may june july august september october november december'.split(' ');
const SOURCE = 'Театр музыкальной комедии';

export async function collect() {
    const { text: html } = await fetchText('https://muzcomedy.ru/playbill/', { gap: 800 });
    const rows = [...html.matchAll(/<div class="title"><a href="(\/playbill\/playbill\/(\d{4})\/([a-z]+)\/(\d{1,2})\/[^"]+)">([^<]+)<\/a><\/div>/gi)];
    const events = [];
    for (let index = 0; index < rows.length; index++) {
        const [raw, path, year, month, day, title] = rows[index];
        const monthNumber = months.indexOf(month.toLowerCase()) + 1;
        if (!monthNumber) continue;
        const before = html.slice(Math.max(0, rows[index].index - 550), rows[index].index);
        const time = [...before.matchAll(/class="spec_day">[^<]*?(\d{1,2}:\d{2})</g)].at(-1)?.[1];
        if (!time) continue;
        const after = html.slice(rows[index].index + raw.length, rows[index + 1]?.index ?? rows[index].index + 2200);
        const booking = after.match(/href="(\/\/tickets\.muzcomedy\.ru\/ru\/performance\/\d+\/)"/)?.[1];
        const iso = `${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}T${time}:00+03:00`;
        if (Number.isNaN(Date.parse(iso))) continue;
        events.push({
            source: SOURCE,
            category: 'musical',
            title: oneLine(title),
            venue: SOURCE,
            address: 'Санкт-Петербург, ул. Итальянская, 13',
            start: iso,
            url: new URL(path, 'https://muzcomedy.ru').href,
            booking: booking ? 'https:' + booking : null,
            summary: null,
        });
    }
    return events;
}
