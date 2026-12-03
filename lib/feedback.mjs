// Разбор payload кнопок реакции: fb:up:<id1>,<id2>
export function parsePayload(payload) {
    const match = String(payload || '').match(/^fb:(up|down):([\w,]+)$/);
    if (!match) return null;
    const ids = match[2].split(',').filter(Boolean);
    return ids.length ? { verdict: match[1], ids } : null;
}
