// Telegram через выгрузку MTProto-сессии (telegram-monitor.py).
// Прямой доступ к t.me из этой сети заблокирован, поэтому схема такая:
// пользователь запускает telegram-monitor.py со своего аккаунта (папки видны
// только пользовательской сессии) → JSONL → этот адаптер.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { eventFromPost } from '../lib/postevent.mjs';

const FILE = process.env.TELEGRAM_EXPORT || join(process.env.PIPELINE_DATA || join(process.cwd(), '.data'), 'telegram-posts.jsonl');

export async function collect() {
    if (!existsSync(FILE)) return [];
    const lines = readFileSync(FILE, 'utf8').split('\n').filter(Boolean);
    const events = [];
    for (const line of lines) {
        let post;
        try { post = JSON.parse(line); } catch { continue; }
        if (!post?.text) continue;
        const event = eventFromPost(post.text, {
            source: `Telegram @${post.channel || 'канал'}`,
            venue: post.title || null,
            url: post.url || null,
            category: 'theatre',
            tags: ['telegram'],
        });
        if (event) events.push(event);
    }
    return events;
}
