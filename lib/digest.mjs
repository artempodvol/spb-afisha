// Отбор и рендер выпуска. Никакой генерации «из головы»: только поля из базы.
import { db, preferenceScore } from './db.mjs';
import { CATEGORY_LABELS } from './candidate.mjs';
import { HOME, WORK, haversine, travelMinutes } from './geo.mjs';
import { formatMoney, plural, clip } from './text.mjs';
import { scoreEvent, explain } from './score.mjs';
import { dedupeEvents } from './dedupe.mjs';
import { loadProfile, learnPreferences, modelSummary } from './preferences.mjs';

const MSK = 'Europe/Moscow';
const WEEKDAY_BOOST = { dance: 2, musical: 2, cinema: 1, theatre: 1, concert: 1 };

const TAG_BY_CATEGORY = {
    dance: '#Танцы', musical: '#Мюзикл', cinema: '#Кино', theatre: '#Театр',
    concert: '#ЖиваяМузыка', active: '#АктивныйОтдых', craft: '#МастерКласс',
    lecture: '#Лекция', museum: '#Выставка', food: '#Еда', games: '#Игры',
};

function mskParts(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: MSK, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    }).formatToParts(date);
    const get = type => parts.find(part => part.type === type)?.value;
    return { day: `${get('year')}-${get('month')}-${get('day')}`, weekday: get('weekday') };
}

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function weekWindow(now = new Date()) {
    const { day, weekday } = mskParts(now);
    const start = new Date(`${day}T00:00:00+03:00`);
    const offset = (7 - WEEKDAY_INDEX[weekday]) % 7;
    const sunday = new Date(start.getTime() + offset * 864e5);
    const end = new Date(sunday.getTime() + 864e5 - 1);
    return { day, start, sunday, end, isWeekend: WEEKDAY_INDEX[weekday] === 0 || WEEKDAY_INDEX[weekday] === 6 };
}

function priceForTwo(event) {
    if (event.free) return { text: 'бесплатно', min: 0, max: 0 };
    if (event.priceMin == null) {
        return { text: event.booking ? 'цена в билетной системе' : 'цену уточнить по ссылке', min: null, max: null };
    }
    const min = event.priceMin * 2;
    const max = (event.priceMax ?? event.priceMin) * 2;
    const text = min === max ? formatMoney(min) : `${formatMoney(min)}–${formatMoney(max)}`;
    return { text: `${text} на двоих`, min, max };
}

export function enrich(events, now = new Date()) {
    const window = weekWindow(now);
    return events.map(event => {
        const start = new Date(event.start);
        const dayKey = mskParts(start).day;
        const weekend = ['Sat', 'Sun'].includes(mskParts(start).weekday);
        const from = weekend ? HOME : WORK;
        const point = event.lat != null ? { lat: event.lat, lon: event.lon } : null;
        const minutes = point ? travelMinutes(from, point) : null;
        const km = point ? haversine(from, point) : null;
        const weekendToday = weekend;
        const earliest = weekendToday ? 11 * 60 : 18 * 60 + 15;
        const startMinutes = Number(new Intl.DateTimeFormat('en-GB', {
            timeZone: MSK, hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(start).replace(':', ''));
        const arrival = earliest + (minutes ?? 60);
        const openNow = Array.isArray(event.tags) && event.tags.includes('сейчас');
        const ongoing = openNow || (Boolean(event.finish) && start.getTime() <= now.getTime() + 3600e3);
        return {
            ...event,
            startDate: start,
            dayKey,
            weekend,
            minutes,
            km,
            ongoing,
            price: priceForTwo(event),
            reachable: ongoing || startMinutes >= arrival + 5,
            lateEnough: ongoing || (weekend ? startMinutes >= 11 * 60 : startMinutes >= 18 * 60 + 15),
        };
    }).filter(event => event.startDate >= window.start && event.startDate <= window.end)
        .filter(event => event.ongoing || event.startDate.getTime() > now.getTime() + 30 * 60000);
}

export function select(events, { limit = 6, now = new Date(), recent = new Set() } = {}) {
    const window = weekWindow(now);
    const profile = loadProfile();
    const model = learnPreferences(profile);
    const filters = profile.filters || {};
    const keywords = (filters.excludeKeywords || []).map(word => word.toLowerCase());

    if (process.env.SCORE_DEBUG) {
        console.error('Профиль:', JSON.stringify(modelSummary(model)));
    }

    const pool = enrich(events, now)
        .filter(event => event.reachable && event.lateEnough)
        // --- жёсткие фильтры из профиля ---
        .filter(event => event.minutes == null || event.minutes <= (profile.travel?.max ?? 90))
        .filter(event => event.price.max == null || event.price.max <= (profile.budget?.max ?? 3000))
        .filter(event => !(filters.excludeCategories || []).includes(event.category))
        .filter(event => !(filters.excludeVenues || []).includes(event.venue))
        .filter(event => !keywords.some(word => event.title.toLowerCase().includes(word)))
        .filter(event => !filters.onlyFree || event.free)
        // «курорт», «база отдыха», «путёвка» — это не план на вечер
        .filter(event => !/курорт|база отдыха|путёвк|санатор|загородн(ый|ая) отель/i.test(event.title))
        // Что закрывается в ближайшие два часа, предлагать уже поздно
        .filter(event => !event.finish || new Date(event.finish).getTime() > now.getTime() + 2 * 3600e3)
        // «Расписание экскурсий» — это не план, а простыня со ссылками
        .filter(event => !/^(расписание|афиша|подборка|дайджест|обзор|календарь|все события)/i.test(event.title.trim()))
        // Посты VK идут в выпуск только с адресом: «где-то когда-то» — не план
        .filter(event => event.source !== 'VK' || Boolean(event.address))
        // один план на площадку и название: повтор сеансов не нужен
        .sort((a, b) => a.startDate - b.startDate);

    // Одно событие из разных источников — одна карточка в выпуске.
    const { events: deduped, merged } = dedupeEvents(pool);
    if (merged) console.error(`Дублей склеено: ${merged}`);

    const seen = new Set();
    const unique = deduped.filter(event => {
        const key = `${event.venue}|${event.title}`.toLocaleLowerCase('ru');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    // Свежие события в приоритете, но если новых мало — показываем и повтор.
    const fresh = unique.filter(event => !recent.has(event.id));
    const candidates = fresh.length >= 4 ? fresh : unique;
    if (fresh.length < unique.length) {
        console.error(`Память выпусков: ${unique.length - fresh.length} событий уже показывали.`);
    }

    const categoryCounts = new Map();
    for (const event of candidates) {
        categoryCounts.set(event.category, (categoryCounts.get(event.category) || 0) + 1);
    }

    const scored = candidates.map(event => {
        const { score, parts } = scoreEvent(event, {
            now, minutes: event.minutes, profile, model, categoryCounts,
        });
        return { event, score, parts };
    })
        .filter(row => row.score >= (filters.minScore ?? -99))
        .sort((a, b) => b.score - a.score || a.event.startDate - b.event.startDate);

    if (process.env.SCORE_DEBUG) {
        for (const row of scored.slice(0, 15)) {
            console.error(`${row.score.toFixed(2).padStart(5)}  ${row.event.title.slice(0, 45)}  [${explain(row.parts)}]`);
        }
    }

    const chosen = [];
    const perCategory = new Map();
    const perDay = new Map();
    const cap = (event) => perCategory.get(event.category) || 0;

    // Первый проход: разнообразие по категориям.
    for (const { event } of scored) {
        if (chosen.length >= limit) break;
        if (cap(event) >= 1) continue;
        const dayCount = perDay.get(event.dayKey) || 0;
        if (dayCount >= 3) continue;
        chosen.push(event);
        perCategory.set(event.category, cap(event) + 1);
        perDay.set(event.dayKey, dayCount + 1);
    }
    // Второй проход: добираем до лимита. При высокой «разнообразности»
    // вторую карточку той же категории не берём вообще.
    const secondCap = (profile.diversity ?? 0.6) >= 0.7 ? 1 : 2;
    for (const { event } of scored) {
        if (chosen.length >= limit) break;
        if (chosen.includes(event)) continue;
        if (cap(event) >= secondCap) continue;
        const dayCount = perDay.get(event.dayKey) || 0;
        if (dayCount >= 3) continue;
        chosen.push(event);
        perCategory.set(event.category, cap(event) + 1);
        perDay.set(event.dayKey, dayCount + 1);
    }

    return chosen.sort((a, b) => a.startDate - b.startDate || (WEEKDAY_BOOST[b.category] || 0) - (WEEKDAY_BOOST[a.category] || 0));
}

const WEEKDAY_NAMES = { Sun: 'воскресенье', Mon: 'понедельник', Tue: 'вторник', Wed: 'среда', Thu: 'четверг', Fri: 'пятница', Sat: 'суббота' };
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function humanDay(date) {
    const { day, weekday } = mskParts(date);
    const [, month, dayOfMonth] = day.split('-').map(Number);
    return `${WEEKDAY_NAMES[weekday]}, ${dayOfMonth} ${MONTHS[month - 1]}`;
}

function timeOf(date) {
    return new Intl.DateTimeFormat('ru-RU', { timeZone: MSK, hour: '2-digit', minute: '2-digit' }).format(date);
}

function whenText(event) {
    if (event.ongoing && !event.finish) return 'открыто сейчас';
    if (event.ongoing && event.finish) {
        const finish = new Date(event.finish);
        return `до ${new Intl.DateTimeFormat('ru-RU', { timeZone: MSK, day: 'numeric', month: 'long' }).format(finish)}`;
    }
    return `${humanDay(event.startDate)}, ${timeOf(event.startDate)}`;
}

function travelText(event) {
    if (event.minutes == null) return 'маршрут не рассчитан · оценка';
    if (event.ongoing) {
        return event.weekend ? `Из дома ≈${event.minutes} мин` : `С работы ≈${event.minutes} мин`;
    }
    const prefix = event.weekend ? 'Из дома' : 'С работы';
    const exit = new Date(event.startDate.getTime() - (event.minutes + 10) * 60000);
    const floor = event.weekend ? null : new Date(`${event.dayKey}T18:00:00+03:00`);
    const leaveAt = floor && exit < floor ? floor : exit;
    return `${prefix} ≈${event.minutes} мин · выйти в ${timeOf(leaveAt)}`;
}

const VENUE_PREFIX = /^(кинотеатра|музея|галереи|театра|фуд-пространства|киностудии|базы отдыха|ресторана|клуба|центра|пространства|школы|студии)\s+/i;

function cleanVenue(value) {
    const text = String(value).replace(VENUE_PREFIX, '').trim();
    return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function whereText(event) {
    const venue = event.venue && event.venue !== 'Санкт-Петербург' ? cleanVenue(event.venue) : null;
    const address = event.address ? event.address.replace(/^Санкт-Петербург,\s*/i, '') : null;
    return [venue, address].filter(Boolean).join(', ') || 'адрес на сайте';
}

function detailText(event) {
    if (!event.summary) return '';
    return clip(event.summary, 110).replace(/[.!?]+$/, '');
}

function card(event, index) {
    const title = event.title;
    const detail = detailText(event);
    const lines = [
        `${index}. ${title}${detail ? ` — ${detail}` : ''}`,
        `🗓 ${whenText(event)} · 📍 ${whereText(event)}`,
        `🚌 ${travelText(event)}`,
        `💸 ${event.price.text}${event.booking ? ' · билеты по ссылке' : ''}`,
        ...(event.food ? [`🍽 ${event.food.name} · ${event.food.kind}, ${event.food.minutes} мин пешком${event.food.hours ? ` · ${event.food.hours}` : ''}`] : []),
        `🔗 ${event.url}`,
    ];
    if (event.booking) lines.push(`🎟 ${event.booking}`);
    return lines.join('\n');
}

export function render(selected, { now = new Date(), limit = 3800 } = {}) {
    const window = weekWindow(now);
    const header = `Что поделать на этой неделе · ${humanDay(now)}`;
    const navParts = [];
    selected.forEach((event, index) => {
        if (event.weekend) return;
        navParts.push(`${CATEGORY_LABELS[event.category].toLowerCase()} — № ${index + 1}`);
    });
    const weekend = selected.map((event, index) => ({ event, index })).filter(item => item.event.weekend);
    if (weekend.length) navParts.push(`на выходные — № ${weekend.map(item => item.index + 1).join(', ')}`);
    const nav = navParts.slice(0, 3).join(' · ');

    const cards = selected.map((event, index) => card(event, index + 1));
    const tags = ['#Петербург', '#ЧтоПоделать', ...new Set(selected.map(event => TAG_BY_CATEGORY[event.category]).filter(Boolean))]
        .slice(0, 6).join(' ');
    const fork = '\n\nЧто проще в последний момент — пункты без брони. Что лучше забронировать сегодня — всё, где указаны билеты или запись.';

    const parts = [];
    let current = `${header}\n\n${nav}\n\n${cards[0] ?? ''}`;
    for (const next of cards.slice(1)) {
        if ((current + '\n\n' + next).length > limit - 300) {
            parts.push(current);
            current = next;
        } else {
            current += '\n\n' + next;
        }
    }
    parts.push(current);
    parts[parts.length - 1] += fork + '\n\n' + tags;
    return parts.map((text, index) => parts.length > 1 ? `[${index + 1}/${parts.length}]\n${text}` : text);
}



