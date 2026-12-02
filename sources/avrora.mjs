// Кино «Аврора» через «Бюро Культуры»: в разметке лежит schema.org ScreeningEvent
// с точным сеансом и ценой.
import { fetchText } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';
import { pickImage } from '../lib/candidate.mjs';

const SOURCE = 'Аврора';

export async function collect() {
    const { text: html } = await fetchText('https://burocultura.ru/cinemas/avrora', { gap: 800 });
    const events = [];
    for (const [, json] of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
        let data;
        try { data = JSON.parse(json); } catch { continue; }
        for (const node of walk(data)) {
            if (!node || (node['@type'] !== 'ScreeningEvent' && node['@type'] !== 'Event')) continue;
            if (!node.startDate || !node.workPresented?.name) continue;
            const price = node.offers?.priceCurrency === 'RUB' && Number(node.offers?.price) > 0
                ? Number(node.offers.price) : null;
            events.push({
                source: SOURCE,
                category: 'cinema',
                title: oneLine(node.workPresented.name),
                venue: 'Кинотеатр «Аврора»',
                address: 'Санкт-Петербург, Невский пр., 60',
                start: node.startDate,
                priceMin: price,
                priceMax: price,
                free: price === 0,
                url: 'https://burocultura.ru/cinemas/avrora',
                image: pickImage(node.image),
                summary: node.description ? oneLine(node.description).slice(0, 200) : null,
            });
        }
    }
    return events;
}

function* walk(node) {
    if (!node || typeof node !== 'object') return;
    yield node;
    for (const value of Object.values(node)) {
        if (value && typeof value === 'object') yield* walk(value);
    }
}
