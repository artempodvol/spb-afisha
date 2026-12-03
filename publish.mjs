// Публикация готовых частей выпуска в MAX.
//   node publish.mjs out/digest-2026-12-02-1.txt [out/digest-2026-12-02-2.txt] [--image out/p.png]
//   node publish.mjs ... --dry-run          — показать план, ничего не отправлять
//   node publish.mjs ... --retry-unknown    — переслать части с неизвестным результатом
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { uploadImage, sendMessage, whoAmI } from './lib/max.mjs';
import { markShown } from './lib/db.mjs';
import { parseArgs } from './lib/publish-args.mjs';
import { loadJournal, createJournal, saveJournal, markPart, planActions, summarize } from './lib/journal.mjs';

const { textPaths, imagePath, retryUnknown, dryRun } = parseArgs(process.argv);
const chatId = process.env.MAX_CHAT_ID || '-81885537267920';

if (!textPaths.length) throw new Error('Укажите файл(ы) с текстом выпуска.');

const stamp = /digest-(\d{4}-\d{2}-\d{2})-\d+\.txt$/.exec(textPaths[0])?.[1] || null;
const texts = textPaths.map(path => {
    const text = readFileSync(path, 'utf8').trim();
    if (!text) throw new Error(`Пустой файл: ${path}`);
    if (text.length > 4000) throw new Error(`Текст длиннее 4000 символов: ${path}`);
    return { path, text };
});

// Журнал: по каждой части видно, отправлена ли она. Без него повторный запуск
// после таймаута отправлял бы уже опубликованное второй раз.
let journal = stamp ? loadJournal(stamp) : null;
if (journal) {
    if (journal.parts.length !== texts.length) {
        throw new Error(`Журнал ${stamp} ждёт ${journal.parts.length} частей, передано ${texts.length}.`);
    }
    if (journal.chatId !== chatId) {
        throw new Error(`Журнал ${stamp} относится к другому чату (${journal.chatId}).`);
    }
} else if (stamp) {
    journal = createJournal(stamp, chatId, textPaths);
}

const plan = journal
    ? planActions(journal, { retryUnknown })
    : texts.map((item, index) => ({ index, file: item.path, action: 'send' }));

if (journal) {
    const blocked = plan.filter(item => item.action === 'blocked');
    if (blocked.length) {
        console.error(`Неизвестен результат отправки частей: ${blocked.map(item => item.index + 1).join(', ')}.`);
        console.error('В канал они могли уйти. Проверьте канал и запустите с --retry-unknown, если их там нет.');
        process.exit(3);
    }
}

if (dryRun) {
    console.log(`Частей: ${texts.length}, картинка: ${imagePath || 'нет'}, журнал: ${journal ? 'есть' : 'нет'}`);
    for (const item of plan) console.log(`  часть ${item.index + 1}: ${item.action} — ${item.file}`);
    console.log(`Итог журнала: ${journal ? JSON.stringify(summarize(journal)) : 'без журнала'}`);
    process.exit(0);
}

const token = process.env.MAX_BOT_TOKEN || readDpapiToken();
if (!token) throw new Error('Нет токена MAX: задайте MAX_BOT_TOKEN или сохраните token.dpapi.');

const me = await whoAmI(token);
console.log(`Бот: @${me.username} (${me.user_id})`);

const pending = plan.filter(item => item.action === 'send');
if (!pending.length) {
    console.log('Все части уже отправлены — отправлять нечего.');
    process.exit(0);
}

let imageToken = null;
if (imagePath && pending.some(item => item.index === 0)) {
    imageToken = await uploadImage(readFileSync(imagePath), token);
    console.log('Картинка загружена.');
}

// Кнопки реакции: одна пара на весь выпуск, оценка ставится всем планам сразу.
let digest = null;
let buttons = [];
if (stamp) {
    try {
        digest = JSON.parse(readFileSync(`out/digest-${stamp}.json`, 'utf8'));
        const ids = digest.selected.map(event => event.id).join(',');
        if (ids) {
            buttons = [[
                { type: 'callback', text: '👍 В точку', payload: `fb:up:${ids}` },
                { type: 'callback', text: '👎 Мимо', payload: `fb:down:${ids}` },
            ]];
        }
    } catch {
        // без digest.json кнопок не будет — не блокируем публикацию
    }
}

const lastIndex = texts.length - 1;
let failed = null;

for (const item of plan) {
    if (item.action === 'skip') {
        console.log(`Часть ${item.index + 1}: уже отправлена, пропускаю.`);
        continue;
    }

    try {
        const mid = await sendMessage({
            token, chatId, text: texts[item.index].text,
            imageToken: item.index === 0 ? imageToken : null,
            buttons: item.index === lastIndex ? buttons : [],
        });
        console.log(`Часть ${item.index + 1} опубликована: ${mid}`);
        if (journal) { markPart(journal, item.index, 'sent', { mid }); saveJournal(journal); }
    } catch (error) {
        const network = error.code === 'NETWORK';
        const status = network ? 'unknown' : 'failed';
        if (journal) {
            markPart(journal, item.index, status, { error: String(error.message).slice(0, 200) });
            saveJournal(journal);
        }
        failed = { index: item.index, status, error };
        console.error(`Часть ${item.index + 1}: ${network ? 'результат неизвестен (сеть)' : `ошибка MAX`} — ${error.message}`);
        break;
    }
}

if (failed) {
    console.error(`Остановлено на части ${failed.index + 1}. Повторный запуск безопасен: ` +
        `опубликованные части пропустятся, неизвестные требуют --retry-unknown.`);
    process.exit(failed.status === 'unknown' ? 3 : 1);
}

// Память выпуска двигаем только когда ушли все части.
if (digest) {
    try {
        markShown(digest.selected.map(event => event.id), stamp);
        console.log(`Запомнено событий: ${digest.selected.length}`);
    } catch (error) {
        console.log(`Не удалось записать память выпуска: ${error.message}`);
    }
}

// Токен читается из DPAPI-хранилища, которое использует Send-MaxWeekendPost.ps1.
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
