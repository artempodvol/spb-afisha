// Публикация в MAX. Локальный curl на Windows использует schannel и падает на
// цепочке сертификатов Минцифры (SEC_E_NO_CREDENTIALS), поэтому ходим из Node:
// https.request принимает ca напрямую, без глобальных переменных окружения.
import { request } from 'node:https';
import { rootCertificates } from 'node:tls';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = 'https://platform-api2.max.ru';
// Свой корень Минцифры добавляем к системным: часть хостов MAX использует
// обычные публичные сертификаты, и подменять хранилище целиком нельзя.
const ca = [...rootCertificates, readFileSync(fileURLToPath(new URL('../max-root.crt', import.meta.url)))];

function call(url, { method = 'POST', headers = {}, body, timeout = 60000 } = {}) {
    return new Promise((resolve, reject) => {
        const target = new URL(url);
        const req = request({
            hostname: target.hostname,
            path: target.pathname + target.search,
            method,
            ca,
            headers,
            timeout,
        }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try { json = JSON.parse(text); } catch { /* не JSON — вернём текст */ }
                resolve({ status: response.statusCode, body: json, text });
            });
        });
        req.on('timeout', () => {
            const error = new Error('MAX API timeout');
            error.code = 'NETWORK';
            req.destroy(error);
        });
        req.on('error', error => {
            if (!error.code) error.code = 'NETWORK';
            reject(error);
        });
        if (body) req.write(body);
        req.end();
    });
}

function jsonBody(value) {
    return Buffer.from(JSON.stringify(value), 'utf8');
}

export async function uploadImage(buffer, token, filename = 'post.png') {
    const created = await call(`${BASE}/uploads?type=image`, {
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: jsonBody({}),
    });
    if (created.status !== 200 || !created.body?.url) {
        const error = new Error(`MAX не выдал адрес загрузки (HTTP ${created.status}): ${created.text.slice(0, 200)}`);
        error.code = 'HTTP';
        error.status = created.status;
        throw error;
    }
    const uploadUrl = new URL(created.body.url);
    if (uploadUrl.protocol !== 'https:') throw new Error('MAX вернул не-HTTPS адрес загрузки.');

    const boundary = '----digest' + randomBytes(8).toString('hex');
    const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="data"; filename="${filename}"\r\n` +
        'Content-Type: image/png\r\n\r\n', 'utf8');
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const uploaded = await call(uploadUrl.href, {
        headers: {
            Authorization: token,
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': head.length + buffer.length + tail.length,
        },
        body: Buffer.concat([head, buffer, tail]),
    });
    if (uploaded.status !== 200) {
        const error = new Error(`MAX отклонил картинку (HTTP ${uploaded.status}): ${uploaded.text.slice(0, 200)}`);
        error.code = 'HTTP';
        error.status = uploaded.status;
        throw error;
    }
    const photo = Object.values(uploaded.body?.photos ?? {})[0];
    if (!photo?.token) throw new Error('MAX не вернул токен картинки.');
    return photo.token;
}

export async function sendMessage({ token, chatId, text, imageToken, buttons = [] }) {
    const message = { text, format: 'markdown' };
    const attachments = [];
    if (imageToken) attachments.push({ type: 'image', payload: { token: imageToken } });
    if (buttons.length) attachments.push({ type: 'inline_keyboard', payload: { buttons: [buttons] } });
    if (attachments.length) message.attachments = attachments;

    for (let attempt = 0; attempt <= 4; attempt++) {
        const response = await call(`${BASE}/messages?chat_id=${encodeURIComponent(chatId)}`, {
            headers: { Authorization: token, 'Content-Type': 'application/json' },
            body: jsonBody(message),
        });
        if (response.status === 400 && response.body?.code === 'attachment.not.ready' && attempt < 4) {
            await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
            continue;
        }
        const mid = response.body?.message?.body?.mid;
        if (response.status !== 200 || !mid) {
            const error = new Error(`MAX не подтвердил публикацию (HTTP ${response.status}): ${response.text.slice(0, 200)}`);
            error.code = 'HTTP';
            error.status = response.status;
            throw error;
        }
        return mid;
    }
    throw new Error('MAX не принял вложение после нескольких попыток.');
}

export async function whoAmI(token) {
    const response = await call(`${BASE}/me`, { method: 'GET', headers: { Authorization: token }, timeout: 20000 });
    if (response.status !== 200) throw new Error(`MAX: HTTP ${response.status}`);
    return response.body;
}


// Опрос обновлений бота: кнопки под постом приходят сюда.
export async function getUpdates(token, marker) {
    // timeout=0 — не держать соединение: нам нужен снимок здесь и сейчас.
    const params = new URLSearchParams({ timeout: '0', limit: '100' });
    if (marker) params.set('marker', String(marker));
    const response = await call(`${BASE}/updates?${params}`, {
        method: 'GET',
        headers: { Authorization: token },
        timeout: 35000,
    });
    if (response.status !== 200) throw new Error(`MAX updates: HTTP ${response.status}`);
    return response.body ?? { updates: [], marker };
}

// Подтверждение нажатия: MAX показывает пользователю короткий тост.
export async function answerCallback(token, callbackId, notification) {
    const query = new URLSearchParams({ callback_id: callbackId, notification }).toString();
    await call(`${BASE}/answers?${query}`, {
        method: 'POST',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        body: Buffer.from('{}'),
        timeout: 20000,
    }).catch(() => null);
}
