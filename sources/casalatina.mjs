// Casa Latina: социальные танцы, вечеринки с вводным уроком.
import { fetchText, mapLimit } from '../lib/http.mjs';
import { oneLine } from '../lib/text.mjs';

const SOURCE = 'Casa Latina';
const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');

export async function collect() {
    const { text: html } = await fetchText('https://casalatindance.com/parties/', { gap: 800 });
    const links = [...new Set([...html.matchAll(/href="(parties\/[a-z0-9-]+)"/gi)]
        .map(match => new URL('/' + match[1], 'https://casalatindance.com/parties/').href))].slice(0, 10);
    const address = extractAddress(html);

    const pages = await mapLimit(links, 3, async url => {
        const { text: page } = await fetchText(url, { gap: 600, timeout: 15000 });
        const heading = page.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
        if (!heading) return null;
        const title = oneLine(heading[1]);
        const body = oneLine(page.slice(heading.index + heading[0].length).split('Вернуться к списку вечеринок')[0]);
        const date = heading[1].replace(/<[^>]+>/g, ' ').match(/(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/iu);
        const time = body.match(/(?:[сc]\s+)(\d{2}:\d{2})\s+до\s+(\d{2}:\d{2})/iu);
        const month = months.indexOf(date?.[2]?.toLowerCase()) + 1;
        if (!month || !time) return null;
        const year = date[3] ? Number(date[3]) : nearestYear(month, Number(date[1]));
        const price = body.match(/Стоимость\s*[:–-]?\s*(\d+)\s*(?:р\.?|₽)/iu);
        return {
            source: SOURCE,
            category: 'dance',
            title: title.replace(/\s+\d{1,2}\s+[а-яё]+(?:\s+\d{4})?!?$/iu, '').trim(),
            venue: 'Casa Latina',
            address,
            start: `${year}-${String(month).padStart(2, '0')}-${String(date[1]).padStart(2, '0')}T${time[1]}:00+03:00`,
            priceMin: price ? Number(price[1]) : null,
            priceMax: price ? Number(price[1]) : null,
            free: false,
            url,
            image: page.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1] || null,
            summary: `Вечеринка до ${time[2]}`,
            tags: ['социальные танцы'],
        };
    });
    return pages.filter(page => page && !Number.isNaN(Date.parse(page.start)));
}

function extractAddress(html) {
    const text = oneLine(html.replace(/<script[\s\S]*?<\/script>/gi, ' '));
    const match = text.match(/(?:ул\.|улица|наб\.|пр\.|просп\.|пер\.)[^.,;|]{3,60},\s*\d+[^.,;|]{0,10}/i);
    return match ? `Санкт-Петербург, ${match[0].trim()}` : 'Санкт-Петербург';
}

// Если год не указан, выбираем ближайший будущий: иначе декабрьская вечеринка
// уедет на год назад.
function nearestYear(month, day) {
    const now = new Date();
    const year = now.getFullYear();
    const candidate = new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T23:59:59+03:00`);
    return candidate.getTime() < now.getTime() - 864e5 ? year + 1 : year;
}
