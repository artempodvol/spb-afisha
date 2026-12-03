// Локальный мост «Мои планы» → бот MAX.
// Страница на GitHub Pages не может носить токен бота, поэтому отправку делает
// этот маленький сервер на вашей машине.
//   node tools/plan-relay.mjs
// Слушает только 127.0.0.1:8787. Секреты берутся из DPAPI, как у publish.mjs.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { sendMessage } from '../lib/max.mjs';

const port = Number(process.env.PLAN_RELAY_PORT || 8787);
const chatId = process.env.MAX_CHAT_ID || '-81885537267920';

function readDpapiToken() {
    if (process.platform !== 'win32') return null;
    try {
        const script = [
            "$p = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/token.dpapi'",
            'if (-not (Test-Path $p)) { exit 1 }',
            "$s = (Get-Content -LiteralPath $p -Raw).Trim() | ConvertTo-SecureString",
            "-join @([System.Net.NetworkCredential]::new('', $s).Password)",
        ].join('; ');
        return execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim() || null;
    } catch {
        return null;
    }
}

const token = process.env.MAX_BOT_TOKEN || readDpapiToken();
if (!token) {
    console.error('Нет токена MAX: задайте MAX_BOT_TOKEN или сохраните token.dpapi.');
    process.exit(1);
}

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
};

createServer((request, response) => {
    if (request.method === 'OPTIONS') {
        response.writeHead(204, cors);
        response.end();
        return;
    }
    if (request.method !== 'POST' || !request.url.startsWith('/plan')) {
        response.writeHead(404, { ...cors, 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ ok: false, error: 'not found' }));
        return;
    }

    let body = '';
    request.on('data', chunk => {
        body += chunk;
        if (body.length > 20000) request.destroy();
    });
    request.on('end', async () => {
        try {
            const payload = JSON.parse(body || '{}');
            const text = String(payload.text || '').trim();
            if (!text) throw new Error('пустой текст');
            const mid = await sendMessage({ token, chatId, text: text.slice(0, 3800) });
            console.log(`[${new Date().toISOString()}] отправлено ${mid}: ${text.slice(0, 60).replace(/\n/g, ' ')}`);
            response.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ ok: true, mid }));
        } catch (error) {
            console.error('ошибка отправки:', error.message);
            response.writeHead(500, { ...cors, 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ ok: false, error: error.message.slice(0, 200) }));
        }
    });
}).listen(port, '127.0.0.1', () => {
    console.log(`Мост планов → MAX: http://127.0.0.1:${port}/plan`);
    console.log('Остановить: Ctrl+C');
});
