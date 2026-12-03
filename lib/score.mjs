// Скоринг плана: прозрачная сумма вкладов с учётом профиля вкусов и обучения.
// Каждый вклад виден в отладке — всегда можно объяснить, почему событие в выпуске.
import { preferenceScore } from './db.mjs';
import { affinityScore } from './preferences.mjs';

const NEUTRAL_CATEGORY = 5;

const BAD_TITLE = [
    [/https?:\/\//i, -2, 'ссылка в заголовке'],
    [/\[club\d+\|/i, -2, 'разметка VK'],
    [/^(рубрика|анонс|афиша|расписание)/i, -1.5, 'служебный заголовок'],
    [/^[^А-ЯЁA-Z«"]/, -0.7, 'заголовок со строчной'],
];

export function scoreEvent(event, {
    now = new Date(),
    minutes,
    profile = {},
    model = null,
    categoryCounts = new Map(),
} = {}) {
    const parts = [];
    const add = (name, delta) => { if (Math.abs(delta) > 0.05) parts.push({ name, delta: round(delta) }); };

    // 1. Вкус к категории — из профиля (ползунки 0..10, 5 = нейтрально).
    const weight = profile.categories?.[event.category] ?? NEUTRAL_CATEGORY;
    add('категория', (weight - NEUTRAL_CATEGORY) * 0.35);

    // 2. Доверие к источнику — из профиля (1.0 = доверяем, 0.2 = соцсеть).
    const trust = profile.sources?.[event.source] ?? 0.5;
    add('источник', (trust - 0.5) * 3);

    // 3. Обучение на лайках/дизлайках.
    if (model) {
        const affinity = affinityScore(event, model);
        for (const part of affinity.parts) add(part.name, part.delta);
        if (affinity.matched.length) event.matchedKeywords = affinity.matched;
    }

    // 4. Ручные оценки категории (старая таблица feedback с вердиктами).
    add('оценки категории', preferenceScore(event.category));

    // 5. Полнота карточки: пустая карточка бесполезна даже для хорошего события.
    if (event.address) add('адрес', 1);
    if (event.priceMin != null) add('цена известна', 0.8);
    if (event.venue) add('площадка', 0.3);
    if (event.image) add('фото', 0.3);

    // 6. Бюджет: сколько на двоих.
    const budget = profile.budget || {};
    const maxForTwo = event.price?.max ?? (event.priceMax != null ? event.priceMax * 2 : null);
    if (event.free) add('бесплатно', budget.freeBoost ?? 1);
    else if (maxForTwo != null) {
        if (maxForTwo <= (budget.preferred ?? 2000)) add('в бюджете', 0.9);
        else if (maxForTwo <= (budget.max ?? 3000)) add('на верхней границе', 0.1);
        else add('дороже бюджета', -2);
    }

    // 7. Дорога.
    const travel = profile.travel || {};
    const distance = minutes ?? event.minutes;
    if (distance != null) {
        if (distance <= (travel.comfort ?? 45)) add('удобно добираться', 0.9);
        else if (distance <= (travel.max ?? 90)) add('далековато', -0.3);
        else add('слишком далеко', -1.5);
    }

    // 8. Срочность: планы на ближайшие пару дней полезнее.
    const hours = (new Date(event.start).getTime() - now.getTime()) / 3600e3;
    if (hours >= 0 && hours <= 48) add('скоро', 0.4);
    if (hours >= 0 && hours <= 12) add('сегодня', 0.3);

    // 9. Новизна: чем реже категория встречается в текущей афише, тем интереснее.
    if (profile.exploration) {
        const count = categoryCounts.get(event.category) ?? 0;
        const novelty = 1 - Math.min(1, count / 20);
        add('новизна', novelty * (profile.exploration ?? 0.5));
    }

    if (event.ongoing) add('без даты окончания', -0.5);

    for (const [pattern, delta, label] of BAD_TITLE) {
        if (pattern.test(event.title)) { add(label, delta); break; }
    }
    if (event.title.length < 20) add('короткий заголовок', -0.8);

    const score = parts.reduce((sum, part) => sum + part.delta, 0);
    return { score: round(score), parts };
}

// Человекочитаемая расшифровка — для логов и отладки.
export function explain(parts) {
    return parts.map(part => `${part.name} ${part.delta > 0 ? '+' : ''}${part.delta}`).join(', ');
}

function round(value) {
    return Math.round(value * 100) / 100;
}
