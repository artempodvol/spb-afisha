// Картинки событий: скачивание с проверками и выбор главного фото для выпуска.
import { writeFileSync } from 'node:fs';

const MAX_BYTES = 8 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Скачивает картинку события. Возвращает { buffer, type } или null.
export async function downloadImage(url, { timeout = 20000 } = {}) {
    if (!url || !/^https:\/\//.test(url)) return null;
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': UA, Accept: 'image/*' },
            redirect: 'follow',
            signal: AbortSignal.timeout(timeout),
        });
        if (!response.ok) return null;
        const type = response.headers.get('content-type') || '';
        if (!/^image\/(jpeg|png|webp)/.test(type)) return null;
        const length = Number(response.headers.get('content-length')) || 0;
        if (length > MAX_BYTES) return null;
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length < 5000 || buffer.length > MAX_BYTES) return null;
        return { buffer, type };
    } catch {
        return null;
    }
}

// Главное фото выпуска: берём картинку первого плана, у которого она есть.
export async function pickHero(selected, limit = 3) {
    for (const event of selected.slice(0, limit)) {
        if (!event.image) continue;
        const image = await downloadImage(event.image);
        if (image) return { ...image, event };
    }
    return null;
}

export function saveImage(image, path) {
    writeFileSync(path, image.buffer);
    return path;
}

// Если у источника нет картинки в разметке, забираем og:image со страницы события.
export async function ogImage(pageUrl) {
    if (!pageUrl || !/^https:\/\//.test(pageUrl)) return null;
    try {
        const response = await fetch(pageUrl, {
            headers: { 'User-Agent': UA, Accept: 'text/html' },
            redirect: 'follow',
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) return null;
        const html = await response.text();
        const match = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i)
            || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image["']/i);
        const url = match?.[1]?.replace(/&amp;/g, '&');
        return url && /^https:\/\//.test(url) ? url : null;
    } catch {
        return null;
    }
}
