import { fetchText } from '../lib/http.mjs';
import { pickImage } from '../lib/candidate.mjs';

const ORIGIN = 'https://spb.kassir.ru';
const LISTING = ORIGIN + '/bilety-na-koncert';

// Kassir marks its local wall-clock times +00:00 in schema.org, but
// displays the same hour on the event page and supplies +03:00 in its UI data.
function localStart(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
    const time = new Date(value.replace(/(?:Z|\+00:00)$/, '+03:00'));
    return Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

export function parse(html, url) {
    const events = [];
    for (const [, json] of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
        let parsed;
        try { parsed = JSON.parse(json); } catch { continue; }
        const nodes = parsed?.['@graph'] || (Array.isArray(parsed) ? parsed : [parsed]);
        for (const event of nodes) {
            if (!event?.name || !String(event['@type']).includes('Event')) continue;
            if (/Event(?:Cancelled|Postponed|MovedOnline)$/.test(event.eventStatus || '')) continue;
            const start = localStart(event.startDate);
            if (!start) continue;
            const offers = Array.isArray(event.offers) ? event.offers : event.offers ? [event.offers] : [];
            const available = offers.filter(offer => !/(?:SoldOut|OutOfStock|Discontinued)$/.test(offer.availability || ''));
            if (offers.length && !available.length) continue;
            const prices = available.filter(offer => offer.priceCurrency === 'RUB')
                .map(offer => offer.price ?? offer.lowPrice)
                .filter(price => price !== null && price !== undefined && String(price).trim() !== '')
                .map(Number).filter(price => Number.isFinite(price) && price >= 0);
            const place = event.location;
            const address = typeof place?.address === 'string' ? place.address
                : [place?.address?.addressLocality, place?.address?.streetAddress].filter(Boolean).join(', ');
            events.push({
                source: 'Kassir.ru', category: 'concert', title: event.name, start,
                venue: place?.name ?? null, address: address || null,
                priceMin: prices.length ? Math.min(...prices) : null,
                priceMax: prices.length ? Math.max(...prices) : null,
                free: prices.length > 0 && prices.every(price => price === 0),
                url, booking: url, image: pickImage(event.image), summary: event.description,
                tags: ['концерт', 'kassir'],
            });
        }
    }
    return events;
}

export async function collect() {
    const { text } = await fetchText(LISTING, { gap: 900, timeout: 12000, retries: 0 });
    const links = [...new Set([...text.matchAll(/href=["']((?:https:\/\/spb\.kassir\.ru)?\/koncert\/[a-z\d_-]+(?:\/[a-z\d_-]+)?)(?:#[^"']*)?["']/gi)]
        .map(match => new URL(match[1], ORIGIN).href))].slice(0, 20);
    if (!links.length) throw new Error('В афише Kassir не найдены ссылки на концерты');
    const events = [];
    let failed = 0;
    for (const url of links) {
        try {
            const page = await fetchText(url, { gap: 900, timeout: 8000, retries: 0 });
            events.push(...parse(page.text, url));
        } catch { failed++; }
    }
    if (failed === links.length) throw new Error('Не открылись страницы концертов Kassir');
    return events;
}
