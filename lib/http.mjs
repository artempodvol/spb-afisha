// HTTP-слой: один пользовательский агент, таймауты, ретраи, троттлинг по хосту,
// корректная раскодировка windows-1251 (часть питерских афиш до сих пор в ней).

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const lastRequest = new Map();

async function throttle(host, gap) {
    const now = Date.now();
    const previous = lastRequest.get(host) || 0;
    const wait = previous + gap - now;
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    lastRequest.set(host, Date.now());
}

export async function fetchText(url, { timeout = 20000, retries = 2, gap = 300, headers = {}, method = 'GET', body } = {}) {
    const host = new URL(url).host;
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
        await throttle(host, gap);
        try {
            const response = await fetch(url, {
                method,
                body,
                redirect: 'follow',
                signal: AbortSignal.timeout(timeout),
                headers: {
                    'User-Agent': UA,
                    'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.5',
                    ...headers,
                },
            });
            if (response.status === 429 || response.status >= 500) {
                const retryAfter = Number(response.headers.get('retry-after')) || 0;
                lastError = new Error(`HTTP ${response.status} for ${url}`);
                // Мост Telegram просит ждать до 10 минут; столько ждать нельзя —
                // источник просто пропускаем до следующего запуска.
                const pause = Math.min(retryAfter * 1000 || 1500 * (attempt + 1), 20000);
                await new Promise(resolve => setTimeout(resolve, pause));
                continue;
            }
            const buffer = Buffer.from(await response.arrayBuffer());
            return { status: response.status, ok: response.ok, url: response.url, text: decode(buffer, response.headers) };
        } catch (error) {
            lastError = error;
            await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
        }
    }
    throw lastError;
}

function decode(buffer, headers) {
    const contentType = headers.get('content-type') || '';
    let charset = /charset=([\w-]+)/i.exec(contentType)?.[1];
    if (!charset) {
        const head = buffer.subarray(0, 2000).toString('latin1');
        charset = /charset=["']?([\w-]+)/i.exec(head)?.[1];
    }
    charset = (charset || 'utf-8').toLowerCase();
    if (!/^(utf-?8|windows-1251|cp1251|koi8-r)$/.test(charset)) charset = 'utf-8';
    try {
        return new TextDecoder(charset === 'cp1251' ? 'windows-1251' : charset).decode(buffer);
    } catch {
        return buffer.toString('utf8');
    }
}

export async function fetchJson(url, options = {}) {
    const response = await fetchText(url, { ...options, headers: { Accept: 'application/json', ...(options.headers || {}) } });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return JSON.parse(response.text);
}

export async function mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            try {
                results[index] = await worker(items[index], index);
            } catch (error) {
                results[index] = { error };
            }
        }
    });
    await Promise.all(runners);
    return results;
}
