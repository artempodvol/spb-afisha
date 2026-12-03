// Telegram без прокси: разбираем экспорт истории из Telegram Desktop.
// Экспорт: канал → ⋮ → «Экспорт истории чата» → формат JSON → result.json.
//   положить в .data/telegram-desktop/result.json
//   либо задать TELEGRAM_DESKTOP_JSON=<путь>
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { eventFromPost } from '../lib/postevent.mjs';

const DEFAULT_PATH = join(process.env.PIPELINE_DATA || join(process.cwd(), '.data'), 'telegram-desktop', 'result.json');

function textOf(message) {
    const raw = message.text;
    if (typeof raw === 'string') return raw;
    if (Array.isArray(raw)) {
        return raw.map(part => (typeof part === 'string' ? part : part?.text || '')).join('');
    }
    return '';
}

function chatsOf(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.chats?.list)) return payload.chats.list.map(item => item.chat || item);
    return [payload];
}

export async function collect(path = process.env.TELEGRAM_DESKTOP_JSON || DEFAULT_PATH) {
    if (!existsSync(path)) return [];

    let payload;
    try {
        payload = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return [];
    }

    const events = [];
    for (const chat of chatsOf(payload)) {
        const name = chat?.name || chat?.title || chat?.username || 'канал';
        const username = chat?.username || null;
        for (const message of chat?.messages || []) {
            if (message?.type && message.type !== 'message') continue;
            const text = textOf(message);
            if (!text) continue;
            const event = eventFromPost(text, {
                source: `Telegram @${name}`,
                url: username && message.id ? `https://t.me/${username}/${message.id}` : null,
                category: 'theatre',
                tags: ['telegram'],
            });
            if (event) events.push(event);
        }
    }
    return events;
}

export async function collectUserExport() {
    return collect(join(process.env.PIPELINE_DATA || join(process.cwd(), '.data'), 'telegram-user', 'result.json'));
}
