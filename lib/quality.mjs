// Что не должно попадать ни в выпуск, ни на страницу афиши.
// Один список правил на всех: раньше фильтры жили только в отборе выпуска,
// и на страницу просачивались «расписания экскурсий» и призывы о помощи.

const LISTING = /^(расписание|афиша|подборка|дайджест|обзор|календарь|все события)/i;
const NOT_AN_EVENT = /курорт|база отдыха|путёвк|санатор|загородн(ый|ая) отель/i;
const CHARITY = /гуманитарн|сбор помощи|принимают помощь|пожертвован|нужна помощь/i;
const GENERIC = /^(экскурсии|экскурсия|концерт|выставка|спектакль|мастер-класс|событие|мероприятие|анонс)$/i;

export function isLowQuality(event) {
    const title = String(event.title || '').trim();
    const place = `${event.venue || ''} ${event.address || ''}`;
    // «Курорт Охта Парк» в адресе — не план на вечер, даже если название нейтральное
    if (NOT_AN_EVENT.test(place)) return true;
    if (!title) return true;
    if (LISTING.test(title)) return true;
    if (NOT_AN_EVENT.test(title)) return true;
    if (CHARITY.test(title)) return true;
    if (GENERIC.test(title)) return true;
    // «В Стрельне до 3 декабря принимают…» — новость, а не план
    if (/^(в|на)\s+[А-ЯЁ][а-яё-]+.*(принимают|открывается|состоится|пройдёт)/i.test(title) && title.length > 90) return true;
    return false;
}

// Отдельно: у события нет ни адреса, ни цены, ни площадки — карточка бесполезна.
export function isBare(event) {
    return !event.address && event.priceMin == null && !event.venue;
}

// Событие вне Петербурга: страница и выпуск — городские.
// «обл.» пишут сокращённо; «ул. Ленинградская» в Пушкине — это Петербург, её не трогаем.
const OUT_OF_CITY = /Ленинградская\s+обл|Московская\s+обл|\bМосква\b|Тверская\s+обл|Новгородская\s+обл|республика\s+Карелия|Гатчинский\s+район/i;
export function isOutOfCity(event) {
    const place = `${event.venue || ''} ${event.address || ''}`;
    return OUT_OF_CITY.test(place);
}
