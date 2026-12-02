// Публикация готовых частей выпуска в MAX.
//   node publish.mjs out/digest-2026-12-02-1.txt [--image out/preview.png]
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { uploadImage, sendMessage, whoAmI } from './lib/max.mjs';

const args = process.argv.slice(2);
const imageIndex = args.indexOf('--image');
const imagePath = imageIndex >= 0 ? args[imageIndex + 1] : null;
const textPaths = args.filter((arg, index) => !arg.startsWith('--') && index !== imageIndex + 1);
const chatId = process.env.MAX_CHAT_ID || '-81885537267920';

const token = process.env.MAX_BOT_TOKEN || readDpapiToken();
if (!token) throw new Error('Нет токена MAX: задайте MAX_BOT_TOKEN или сохраните token.dpapi.');
if (!textPaths.length) throw new Error('Укажите файл(ы) с текстом выпуска.');

const me = await whoAmI(token);
console.log(`Бот: @${me.username} (${me.user_id})`);

let imageToken = null;
if (imagePath) {
    imageToken = await uploadImage(readFileSync(imagePath), token);
    console.log('Картинка загружена.');
}

for (let index = 0; index < textPaths.length; index++) {
    const text = readFileSync(textPaths[index], 'utf8').trim();
    if (!text) throw new Error(`Пустой файл: ${textPaths[index]}`);
    if (text.length > 4000) throw new Error(`Текст длиннее 4000 символов: ${textPaths[index]}`);
    const mid = await sendMessage({
        token, chatId, text,
        imageToken: index === 0 ? imageToken : null,
    });
    console.log(`Опубликовано: ${mid}`);
}

// Токен читается из DPAPI-хранилища, которое использует Send-MaxWeekendPost.ps1.
function readDpapiToken() {
    if (process.platform !== 'win32') return null;
    try {
        const script = [
            "$p = Join-Path $env:LOCALAPPDATA 'MaxChatPublisher/token.dpapi'",
            'if (-not (Test-Path $p)) { exit 1 }',
            "$s = Get-Content -LiteralPath $p -Raw | ConvertTo-SecureString",
            "-join @([System.Net.NetworkCredential]::new('', $s).Password)",
        ].join('; ');
        return execFileSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim() || null;
    } catch {
        return null;
    }
}
