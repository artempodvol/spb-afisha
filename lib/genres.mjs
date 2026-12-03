// Жанры для музыки: определяем по явным словам в названии и описании.
// Ничего не додумываем: нет сигнала — жанр не проставляется.
//
// Важно: в JavaScript \b работает только по ASCII, поэтому для кириллицы
// используем явные границы через lookaround.
export const GENRES = {
    rock: 'Рок',
    metal: 'Метал',
    punk: 'Панк',
    indie: 'Инди',
    jazz: 'Джаз',
    blues: 'Блюз',
    classical: 'Классика',
    electronic: 'Электроника',
    hiphop: 'Хип-хоп',
    pop: 'Поп',
    folk: 'Фолк',
    bard: 'Авторская песня',
    reggae: 'Регги',
    chanson: 'Шансон',
    soundtrack: 'Саундтрек',
    organ: 'Орган',
};

const LEFT = '(?<![a-zа-яё])';
const RIGHT = '(?![a-zа-яё])';
const word = (...stems) => new RegExp(LEFT + '(?:' + stems.join('|') + ')' + RIGHT, 'i');

// Порядок важен: специфичные жанры раньше широких.
const RULES = [
    ['metal', word('металл?(?:ик|ьн)?', 'metal', 'дэт-?метал[а-яё]*', 'блэк-?метал[а-яё]*')],
    ['punk', word('панк[а-яё]*', 'punk')],
    ['hiphop', word('хип-?хоп[а-яё]*', 'рэп[а-яё]*', 'rap', 'hip-?hop')],
    ['electronic', word('электронн[а-яё]*', 'электроник[а-яё]*', 'техно', 'techno', 'хаус', 'house',
        'транс', 'trance', 'диджей[а-яё]*', 'dj', 'эмбиент', 'ambient')],
    ['jazz', word('джаз[а-яё]*', 'jazz', 'биг-?бэнд[а-яё]*', 'big\\s+band')],
    ['blues', word('блюз[а-яё]*', 'blues')],
    ['reggae', word('регги', 'reggae', 'ска', 'ska')],
    ['chanson', word('шансон[а-яё]*')],
    ['bard', word('бард[а-яё]*', 'авторск[а-яё]*')],
    ['indie', word('инди', 'indie')],
    ['folk', word('фолк[а-яё]*', 'folk', 'народн[а-яё]*', 'этническ[а-яё]*', 'фольклор[а-яё]*')],
    ['classical', word('симфони[а-яё]*', 'классическ[а-яё]*', 'оперн[а-яё]*',
        'камерн[а-яё]*', 'барочн[а-яё]*')],
    ['organ', word('орган[а-яё]*', 'органист[а-яё]*', 'organ')],
    ['soundtrack', word('саундтрек[а-яё]*', 'soundtrack', 'кино-?концерт[а-яё]*')],
    ['pop', word('поп', 'pop', 'эстрадн[а-яё]*')],
    ['rock', word('рок[а-яё]*', 'rock')],
];

// Возвращает до двух жанров: специфичный и, если есть, широкий.
export function detectGenres(event) {
    const haystack = [
        event.title,
        event.summary,
        event.venue,
        ...(Array.isArray(event.tags) ? event.tags : []),
    ].filter(Boolean).join(' ').toLowerCase();

    if (!haystack) return [];
    const found = [];
    for (const [genre, pattern] of RULES) {
        if (pattern.test(haystack) && !found.includes(genre)) found.push(genre);
    }
    return found.slice(0, 2);
}

export function genreLabel(genre) {
    return GENRES[genre] || genre;
}
