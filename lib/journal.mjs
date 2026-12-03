// Журнал отправки выпуска: по каждой части известно, отправлена ли она.
// Нужен, чтобы после сбоя не пересылать уже опубликованное и не гадать о
// результате, когда ответ не получен.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';

export function journalPath(stamp) {
    return `out/journal-${stamp}.json`;
}

export function loadJournal(stamp) {
    const path = journalPath(stamp);
    if (!existsSync(path)) return null;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return null;
    }
}

export function createJournal(stamp, chatId, files) {
    return {
        stamp,
        chatId,
        created: new Date().toISOString(),
        parts: files.map((file, index) => ({ index, file, status: 'pending' })),
    };
}

export function saveJournal(journal) {
    const path = journalPath(journal.stamp);
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(journal, null, 2), 'utf8');
    renameSync(temporary, path); // атомарная замена
    return path;
}

export function markPart(journal, index, status, extra = {}) {
    const part = journal.parts.find(item => item.index === index);
    if (!part) throw new Error(`В журнале нет части ${index}`);
    part.status = status;
    part.at = new Date().toISOString();
    Object.assign(part, extra);
    return part;
}

// Что делать с каждой частью. Неопределённый результат по умолчанию не
// пересылается: нужен явный --retry-unknown.
export function planActions(journal, { retryUnknown = false } = {}) {
    return journal.parts.map(part => {
        if (part.status === 'sent') return { index: part.index, file: part.file, action: 'skip' };
        if (part.status === 'unknown' && !retryUnknown) {
            return { index: part.index, file: part.file, action: 'blocked' };
        }
        return { index: part.index, file: part.file, action: 'send' };
    });
}

export function summarize(journal) {
    const counts = { pending: 0, sent: 0, failed: 0, unknown: 0 };
    for (const part of journal.parts) counts[part.status] = (counts[part.status] || 0) + 1;
    return counts;
}
