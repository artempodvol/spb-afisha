// Скоринг плана: не «нравится/не нравится», а прозрачная сумма факторов.
// Каждый вклад виден в отладке — можно объяснить, почему событие попало в выпуск.
import { preferenceScore } from './db.mjs';

// Насколько доверяем источнику: у площадок и билетных систем данные полные,
// у соцсетей — «что-то где-то».
const SOURCE_TRUST = [
    [/^Яндекс Афиша$/, 2],
    [/^Timepad$/, 2],
    [/^Театр музыкальной комедии$/, 2],
    [/^Аврора$/, 2],
    [/^Casa Latina$/, 2],
    [/^АРТМУЗА$/, 1.5],
    [/^KudaGo$/, 1],
    [/^(VK|Telegram)/, -3],
];

const CATEGORY_WEIGHT = {
    dance: 3, musical: 3, cinema: 2, theatre: 2, concert: 2,
    museum: 1.5, active: 1.5, craft: 1.5, lecture: 1, games: 1, food: 1,
};

const BAD_TITLE = [
    [/https?:\/\//i, -2, 'ссылка в заголовке'],
    [/\[club\d+\|/i, -2, 'разметка VK'],
    [/^(рубрика|анонс|афиша|расписание)/i, -1.5, 'служебный заголовок'],
    [/^[^А-ЯЁA-Z«"]/, -0.7, 'заголовок со строчной'],
];

export function scoreEvent(event, { now = new Date(), minutes } = {}) {
    const parts = [];
    const add = (name, delta) => { if (delta) parts.push({ name, delta }); };

    add('категория', CATEGORY_WEIGHT[event.category] ?? 1);

    const trust = SOURCE_TRUST.find(([pattern]) => pattern.test(String(event.source)))?.[1] ?? 0;
    add('источник', trust);

    const personal = preferenceScore(event.category);
    add('предпочтения', personal);

    // Полнота данных: пустая карточка бесполезна, даже если событие хорошее.
    if (event.address) add('адрес', 1);
    if (event.priceMin != null) add('цена известна', 0.8);
    if (event.venue) add('площадка', 0.3);
    if (event.image) add('фото', 0.3);

    const maxForTwo = event.price?.max ?? (event.priceMax != null ? event.priceMax * 2 : null);
    if (event.free) add('бесплатно', 1);
    else if (maxForTwo != null) {
        if (maxForTwo <= 2000) add('в бюджете', 0.8);
        else if (maxForTwo > 3000) add('дорого', -2);
    }

    const travel = minutes ?? event.minutes;
    if (travel != null) {
        if (travel <= 30) add('близко', 1);
        else if (travel <= 45) add('нормально', 0.5);
        else if (travel > 60) add('далеко', -1);
    }

    const hours = (new Date(event.start).getTime() - now.getTime()) / 3600e3;
    if (hours >= 0 && hours <= 48) add('скоро', 0.4);
    if (hours >= 0 && hours <= 12) add('сегодня', 0.3);

    if (event.ongoing) add('без даты окончания', -0.5);

    for (const [pattern, delta, label] of BAD_TITLE) {
        if (pattern.test(event.title)) { add(label, delta); break; }
    }
    if (event.title.length < 20) add('короткий заголовок', -0.8);

    const score = parts.reduce((sum, part) => sum + part.delta, 0);
    return { score: Math.round(score * 100) / 100, parts };
}

// Человекочитаемая расшифровка — для логов и отладки.
export function explain(parts) {
    return parts.map(part => `${part.name} ${part.delta > 0 ? '+' : ''}${part.delta}`).join(', ');
}
