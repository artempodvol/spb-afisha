// Проверка источников из sources/registry.json: только живой ответ 200 и
// реальные события на странице. Результат пишется обратно в реестр (enabled).
//   node tools/verify-sources.mjs            — проверить и показать
//   node tools/verify-sources.mjs --apply    — включить прошедшие проверку
import { readFileSync, writeFileSync } from 'node:fs';
import { fetchText } from '../lib/http.mjs';

const REGISTRY = 'sources/registry.json';
const registry = JSON.parse(readFileSync(REGISTRY, 'utf8'));
const apply = process.argv.includes('--apply');

const results = [];
for (const source of registry.sources) {
    const started = Date.now();
    try {
        const response = await fetchText(source.url, { gap: 700, timeout: 20000, retries: 1 });
        const text = response.text || '';
        const eventJson = [...text.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
            .filter(match => /"@type"\s*:\s*"[^"]*Event"/.test(match[1])).length;
        const dates = (text.match(/\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)/gi) || []).length;
        const ok = response.ok && (eventJson > 0 || dates >= 3);
        results.push({
            source, status: response.status, ok, eventJson, dates,
            ms: Date.now() - started,
            note: !response.ok ? `HTTP ${response.status}` : (eventJson ? `JSON-LD Event: ${eventJson}` : `дат в тексте: ${dates}`),
        });
    } catch (error) {
        results.push({ source, status: 0, ok: false, eventJson: 0, dates: 0, ms: Date.now() - started, note: error.message.slice(0, 80) });
    }
}

for (const row of results) {
    const marker = row.ok ? '✅' : '—';
    console.log(`${marker} ${row.source.id.padEnd(16)} ${String(row.status).padEnd(4)} ${row.note.padEnd(28)} ${row.source.url}`);
}

const passed = results.filter(row => row.ok);
console.log(`\nПроверено: ${results.length}, прошли: ${passed.length}`);

if (apply) {
    for (const row of results) row.source.enabled = row.ok;
    row: for (const source of registry.sources) {
        const result = results.find(item => item.source.id === source.id);
        source.enabled = Boolean(result?.ok);
        source.verifiedAt = result?.ok ? new Date().toISOString().slice(0, 10) : undefined;
        source.note = result?.note;
    }
    writeFileSync(REGISTRY, JSON.stringify(registry, null, 2), 'utf8');
    console.log('Реестр обновлён.');
}
