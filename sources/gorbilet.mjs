// Публичные анонсы Горбилета: страницы сайта запрашивают CAPTCHA.
import { curlText, detectProxy } from '../lib/proxyhttp.mjs';
import { parsePosts } from './telegram-direct.mjs';

const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');

export async function collect() {
    const proxy = await detectProxy();
    const html = curlText('https://t.me/s/gorbilet', { proxy, timeout: 15 });
    const now = new Date();
    return parsePosts(html, 'gorbilet').flatMap(post => parseAnnouncement(post, now));
}

export function parseAnnouncement(post, now) {
    const { text, datetime, url } = post;
    if (/разыгрыва|победител|гороскоп|длинных выходных|собрали.*список/iu.test(text)) return [];
    const match = text.match(/^«([^»]{2,100})»/u);
    if (!match) return [];
    const date = text.match(/(?:^|[•.!]\s*)(\d{1,2})\s+([а-яё]+)\s+в\s+([01]?\d|2[0-3]):([0-5]\d)/iu);
    const month = months.indexOf(date?.[2].toLowerCase());
    if (month < 0) return [];
    const published = new Date(datetime);
    if (!Number.isFinite(+published)) return [];
    const year = published.getUTCFullYear() + Number(published.getUTCMonth() === 11 && month === 0);
    const day = Number(date[1]);
    if (day < 1 || day > new Date(Date.UTC(year, month + 1, 0)).getUTCDate()) return [];
    const start = new Date(Date.UTC(year, month, day, Number(date[3]) - 3, Number(date[4])));
    if (start <= now || start < published) return [];
    const price = text.match(/купить билет\s*[—–-]\s*от\s+([\d\s]+)\s*₽/iu);
    const category = /балет|спектакль/iu.test(text) ? 'theatre' : /концерт/iu.test(text) ? 'concert' : null;
    if (!category) return [];
    return [{ title: match[1], start: start.toISOString(), source: 'Горбилет · Telegram',
        category, url, priceMin: price ? Number(price[1].replace(/\s/g, '')) : null,
        tags: ['telegram'], summary: text.slice(0, 500) }];
}
