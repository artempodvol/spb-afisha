// Сбор реальных кандидатов-сообществ: со страниц площадок, которые мы уже читаем.
// Модель потом только ранжирует и объясняет, а не придумывает адреса.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fetchText } from './lib/http.mjs';

const PAGES = [
    'https://muzcomedy.ru/',
    'https://casalatindance.com/',
    'https://burocultura.ru/cinemas/avrora',
    'https://kudago.com/spb/',
    'https://votkuda.ru/',
    'https://spb.timepad.ru/',
];

const FILE = 'candidates.json';
const known = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : [];
const found = new Map(known.map(item => [`${item.kind}:${item.handle}`, item]));

for (const page of PAGES) {
    try {
        const { text: html } = await fetchText(page, { gap: 3000, timeout: 20000 });
        const handles = [
            ...[...html.matchAll(/https?:\/\/t\.me\/(?:s\/)?([A-Za-z0-9_]{4,32})/g)].map(m => ({ kind: 'telegram', handle: m[1] })),
            ...[...html.matchAll(/https?:\/\/(?:m\.)?vk\.com\/([A-Za-z0-9_.]{2,64})/g)]
                .map(m => ({ kind: 'vk', handle: m[1] }))
                .filter(item => !['share', 'away', 'widget', 'dev', 'apps'].includes(item.handle)),
        ];
        for (const item of handles) {
            const key = `${item.kind}:${item.handle}`;
            const existing = found.get(key);
            if (existing) existing.seen += 1;
            else found.set(key, { ...item, source: page, seen: 1, status: 'new' });
        }
        console.log(`${page}: +${handles.length}`);
    } catch (error) {
        console.log(`${page}: ${error.cause?.code || error.message}`);
    }
}

const list = [...found.values()].sort((a, b) => b.seen - a.seen);
writeFileSync(FILE, JSON.stringify(list, null, 2), 'utf8');
console.log(`Кандидатов: ${list.length} (telegram ${list.filter(i => i.kind === 'telegram').length}, vk ${list.filter(i => i.kind === 'vk').length})`);
