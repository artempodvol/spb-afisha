// HTTP через локальный прокси: Node fetch не умеет SOCKS, а curl умеет.
// Используется только для Telegram — остальные источники ходят напрямую.
import { spawnSync } from 'node:child_process';
import { connect } from 'node:net';

// Ищем уже настроенный локальный прокси: сначала переменная, потом типовые порты
// xray/v2ray (10808 — SOCKS5, 10809 — HTTP). Никаких внешних прокси.
export async function detectProxy() {
    if (process.env.TG_PROXY_URL) return process.env.TG_PROXY_URL;
    const candidates = [
        'socks5h://127.0.0.1:10808',
        'http://127.0.0.1:10809',
    ];
    for (const candidate of candidates) {
        const port = Number(new URL(candidate).port);
        if (await isOpen('127.0.0.1', port)) return candidate;
    }
    return null;
}

function isOpen(host, port, timeout = 800) {
    return new Promise(resolve => {
        const socket = connect({ host, port, timeout });
        const done = ok => { socket.destroy(); resolve(ok); };
        socket.once('connect', () => done(true));
        socket.once('timeout', () => done(false));
        socket.once('error', () => done(false));
    });
}

export function curlText(url, { proxy, timeout = 25 } = {}) {
    const args = [
        '--silent', '--show-error', '--compressed',
        '--max-time', String(timeout),
        '--user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
    ];
    if (proxy) args.push('--proxy', proxy);
    args.push(url);

    const result = spawnSync('curl', args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    if (result.status !== 0) {
        throw new Error(`curl ${result.status}: ${(result.stderr || '').slice(0, 120)}`);
    }
    return result.stdout;
}
