// Изолированный тест кнопок MAX: отправляет временное сообщение с кнопками,
// ждёт нажатия, затем удаляет сообщение. Выпуск не публикуется.
//   node test-buttons.mjs [--chat <id>] [--wait 90]
import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { rootCertificates } from 'node:tls';

const ca = [...rootCertificates, readFileSync('max-root.crt')];
const token = process.env.MAX_BOT_TOKEN;
if (!token) throw new Error('Нужен MAX_BOT_TOKEN');

const args = process.argv.slice(2);
if (!args.includes('--yes')) {
    console.log('Это отправит техническое сообщение в чат MAX и удалит его.');
    console.log('Запуск: node tools/test-buttons.mjs --yes [--chat <id>] [--wait 90]');
    process.exit(1);
}
const chatId = args.includes('--chat') ? args[args.indexOf('--chat') + 1] : (process.env.MAX_CHAT_ID || '-81885537267920');
const waitSeconds = Number(args.includes('--wait') ? args[args.indexOf('--wait') + 1] : 90);

function call(path, { method = 'GET', body } = {}) {
    return new Promise((resolve, reject) => {
        const target = new URL('https://platform-api2.max.ru' + path);
        const req = request({
            hostname: target.hostname, path: target.pathname + target.search, method, ca,
            headers: { Authorization: token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            timeout: 30000,
        }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

const markerBefore = JSON.parse((await call('/updates?timeout=0&limit=1')).text).marker;

const message = {
    text: 'Проверка кнопок. Это техническое сообщение, оно удалится автоматически.',
    attachments: [{
        type: 'inline_keyboard',
        payload: {
            buttons: [[
                { type: 'callback', text: '👍 Тест ок', payload: 'fb:test:up' },
                { type: 'callback', text: '👎 Тест мимо', payload: 'fb:test:down' },
            ]],
        },
    }],
};

const sent = await call(`/messages?chat_id=${chatId}`, { method: 'POST', body: JSON.stringify(message) });
console.log('отправка:', sent.status);
const mid = JSON.parse(sent.text)?.message?.body?.mid;
if (!mid) { console.log(sent.text.slice(0, 300)); process.exit(1); }
console.log('mid:', mid, '| чат:', chatId);
console.log(`жду нажатия ${waitSeconds} с...`);

let pressed = null;
const started = Date.now();
while (Date.now() - started < waitSeconds * 1000 && !pressed) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    const updates = JSON.parse((await call(`/updates?timeout=0&limit=20&marker=${markerBefore}`)).text);
    for (const update of updates.updates || []) {
        if (update.callback?.payload) { pressed = update.callback; break; }
    }
}

if (pressed) {
    console.log('НАЖАТИЕ ПОЛУЧЕНО:', JSON.stringify(pressed).slice(0, 300));
} else {
    console.log('нажатий не было');
}

const removed = await call(`/messages?message_id=${mid}`, { method: 'DELETE' });
console.log('удаление тестового сообщения:', removed.status, removed.text.slice(0, 120));
