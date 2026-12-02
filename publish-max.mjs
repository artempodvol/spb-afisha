import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { OPENAI_API_KEY, MAX_BOT_TOKEN, MAX_CHAT_ID, OPENAI_MODEL, QUESTION } = process.env;
const chatId = MAX_CHAT_ID || '-81885537267920';
const certificate = fileURLToPath(new URL('./max-root.crt', import.meta.url));

if (!OPENAI_API_KEY || !MAX_BOT_TOKEN) {
    throw new Error('Set OPENAI_API_KEY and MAX_BOT_TOKEN in GitHub Actions secrets.');
}
if (!/^-?\d+$/.test(chatId) || !/^[\w-]+$/.test(MAX_BOT_TOKEN)) {
    throw new Error('Invalid MAX chat ID or bot token.');
}

const today = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'full',
    timeZone: 'Europe/Moscow',
}).format();
const question = QUESTION?.trim() || 'Подбери бесплатные мероприятия в Санкт-Петербурге на ближайшую субботу и воскресенье. Предпочтительны места недалеко от Гражданского проспекта и занятия в помещении зимой. Проверь даты, адреса, цены и регистрацию. Дай 3–5 вариантов с буквами А, Б, В, Г, Д и ссылками на организаторов.';
const result = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
    },
    body: JSON.stringify({
        model: OPENAI_MODEL || 'gpt-5-mini',
        instructions: `Сегодня ${today}. Отвечай по-русски для поста в MAX. Если нужны актуальные сведения, используй веб-поиск. Давай открываемые ссылки и отмечай сведения, которые не удалось подтвердить. Пиши до 3500 символов.`,
        input: question,
        tools: [{ type: 'web_search' }],
        max_output_tokens: 3500,
        store: false,
    }),
    signal: AbortSignal.timeout(240000),
});
if (!result.ok) {
    const error = await result.json().catch(() => ({}));
    const code = error.error?.code || error.error?.type || 'unknown';
    throw new Error(`OpenAI API failed (HTTP ${result.status}, code: ${code}).`);
}

const response = await result.json();
const answer = (response.output ?? [])
    .filter(item => item.type === 'message')
    .flatMap(item => item.content)
    .filter(part => part.type === 'output_text')
    .map(part => part.text)
    .join('\n\n')
    .trim();
if (response.status !== 'completed' || !answer || answer.length > 4000) {
    throw new Error('OpenAI did not return a complete answer within the MAX message limit.');
}

const buttons = [];
for (const match of answer.matchAll(/https:\/\/[^\s<>()\]]+/g)) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    if (!buttons.some(button => button.url === url)) {
        buttons.push({ type: 'link', text: `Источник ${buttons.length + 1}`, url });
    }
    if (buttons.length === 3) break;
}
const message = { text: answer, format: 'markdown' };
const imageResponse = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
    },
    body: JSON.stringify({
        model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare',
        size: '1024x1536',
        quality: 'medium',
        output_format: 'png',
        prompt: `Создай стильную русскоязычную инфографику для телефона по ответу ниже. Используй короткий заголовок, ясную иерархию и крупные подписи. Если есть пункты А–Д, сохрани буквы. Не добавляй событий, адресов или цен от себя. Полные ссылки не рисуй. Текст ответа:\n\n${answer}`,
    }),
    signal: AbortSignal.timeout(240000),
});
if (!imageResponse.ok) {
    throw new Error(`OpenAI image generation failed (HTTP ${imageResponse.status}).`);
}
const image = (await imageResponse.json()).data?.[0]?.b64_json;
if (!image) throw new Error('OpenAI did not return an image.');

const endpoint = maxApi('uploads?type=image');
if (endpoint.status !== 200 || !endpoint.body.url) throw new Error('MAX did not create an image upload.');
const uploadUrl = new URL(endpoint.body.url);
if (uploadUrl.protocol !== 'https:') throw new Error('MAX returned an invalid upload URL.');
const form = new FormData();
form.append('data', new Blob([Buffer.from(image, 'base64')], { type: 'image/png' }), 'post.png');
const uploaded = await fetch(uploadUrl, {
    method: 'POST',
    headers: { Authorization: MAX_BOT_TOKEN },
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
});
if (!uploaded.ok) throw new Error(`MAX rejected the image (HTTP ${uploaded.status}).`);
const photo = Object.values((await uploaded.json()).photos ?? {})[0]?.token;
if (!photo) throw new Error('MAX did not return an image token.');
message.attachments = [{ type: 'image', payload: { token: photo } }];
if (buttons.length) {
    message.attachments.push({ type: 'inline_keyboard', payload: { buttons: [buttons] } });
}

function maxApi(path, body) {
    const config = [`header = "Authorization: ${MAX_BOT_TOKEN}"`];
    if (body) {
        config.push('header = "Content-Type: application/json"',
            `data-binary = ${JSON.stringify(JSON.stringify(body))}`);
    }
    const sent = spawnSync('curl', [
    '--silent', '--show-error', '--max-time', '30',
    '--cacert', certificate, '--config', '-', '--request', 'POST',
    '--write-out', '%{http_code}', `https://platform-api2.max.ru/${path}`,
], {
    input: config.join('\n'),
    encoding: 'utf8',
});
if (sent.status !== 0) {
    throw new Error('MAX did not confirm delivery. Check the channel before rerunning.');
}
    return { status: Number(sent.stdout.slice(-3)), body: JSON.parse(sent.stdout.slice(0, -3)) };
}

for (let retry = 0; ; retry++) {
    const { status, body } = maxApi(`messages?chat_id=${chatId}`, message);
    if (status === 400 && body.code === 'attachment.not.ready' && retry < 4) {
        await new Promise(resolve => setTimeout(resolve, 1000 * (2 ** retry)));
        continue;
    }
    if (status !== 200 || !body.message?.body?.mid) {
        throw new Error(`MAX did not confirm delivery (HTTP ${status}).`);
    }
    console.log(`MAX published message ${body.message.body.mid}`);
    break;
}
