// Настройка вкусов: ползунки категорий, бюджет, дорога, разнообразие, фильтры.
//   node profile.mjs show
//   node profile.mjs set categories.dance 10
//   node profile.mjs set budget.preferred 1500
//   node profile.mjs set travel.comfort 30
//   node profile.mjs set exploration 0.8
//   node profile.mjs set diversity 0.9
//   node profile.mjs set sources.VK 0
//   node profile.mjs exclude стендап        (слово в названии)
//   node profile.mjs include стендап
//   node profile.mjs excludeCategory craft
//   node profile.mjs reset
import { loadProfile, saveLocal, learnPreferences, modelSummary } from './lib/preferences.mjs';
import { CATEGORY_LABELS } from './lib/candidate.mjs';

const [, , command, key, rawValue] = process.argv;

function show() {
    const profile = loadProfile();
    console.log('Категории (0–10, 5 = нейтрально):');
    for (const [category, weight] of Object.entries(profile.categories || {})) {
        const bar = '█'.repeat(Math.round(weight)) + '░'.repeat(10 - Math.round(weight));
        console.log(`  ${CATEGORY_LABELS[category] || category}`.padEnd(22) + `${bar} ${weight}`);
    }
    console.log('\nБюджет на двоих:', profile.budget?.preferred, '₽ желательно,', profile.budget?.max, '₽ максимум');
    console.log('Дорога:', profile.travel?.comfort, 'мин комфортно,', profile.travel?.max, 'мин предел');
    console.log('Новизна (exploration):', profile.exploration, '| Разнообразие:', profile.diversity);
    console.log('Источники:', Object.entries(profile.sources || {}).map(([name, weight]) => `${name} ${weight}`).join(', '));
    const filters = profile.filters || {};
    console.log('Исключено:', JSON.stringify({ категории: filters.excludeCategories, слова: filters.excludeKeywords, площадки: filters.excludeVenues }));
    if (filters.onlyFree) console.log('Только бесплатное: да');

    const model = learnPreferences(profile);
    const summary = modelSummary(model);
    console.log('\nВыучено на оценках:', `${summary['лайков']} 👍 / ${summary['дизлайков']} 👎`);
    if (summary['категории'].length) console.log('  категории:', summary['категории'].join(', '));
    if (summary['площадки'].length) console.log('  площадки:', summary['площадки'].join(', '));
    if (summary['слова'].length) console.log('  слова:', summary['слова'].join(', '));
}

function setValue(path, value) {
    const parts = path.split('.');
    const patch = {};
    let cursor = patch;
    parts.forEach((part, index) => {
        if (index === parts.length - 1) cursor[part] = value;
        else { cursor[part] = {}; cursor = cursor[part]; }
    });
    saveLocal(patch);
    console.log(`Сохранено: ${path} = ${value}`);
}

function toggleKeyword(action) {
    const profile = loadProfile();
    const current = new Set((profile.filters?.excludeKeywords || []).filter(Boolean));
    const word = key || rawValue;
    if (!word) { console.error('Укажите слово: node profile.mjs exclude стендап'); process.exit(1); }
    if (action === 'exclude') current.add(word); else current.delete(word);
    saveLocal({ filters: { excludeKeywords: [...current] } });
    console.log('Исключённые слова:', [...current].join(', ') || 'нет');
}

function toggleCategory(action) {
    const profile = loadProfile();
    const current = new Set((profile.filters?.excludeCategories || []).filter(Boolean));
    const category = key || rawValue;
    if (!category) { console.error('Укажите категорию: node profile.mjs excludeCategory craft'); process.exit(1); }
    if (action === 'exclude') current.add(category); else current.delete(category);
    saveLocal({ filters: { excludeCategories: [...current] } });
    console.log('Исключённые категории:', [...current].join(', ') || 'нет');
}

if (command === 'show' || !command) show();
else if (command === 'set') {
    const numeric = Number(rawValue);
    if (Number.isNaN(numeric)) { console.error('Нужно число: node profile.mjs set categories.dance 10'); process.exit(1); }
    setValue(key, numeric);
} else if (command === 'exclude') toggleKeyword('exclude');
else if (command === 'include') toggleKeyword('include');
else if (command === 'excludeCategory') toggleCategory('exclude');
else if (command === 'includeCategory') toggleCategory('include');
else if (command === 'reset') {
    const { rmSync, existsSync } = await import('node:fs');
    if (existsSync('profile.local.json')) rmSync('profile.local.json');
    console.log('Личный профиль сброшен, действуют значения по умолчанию из profile.json');
} else {
    console.log('Команды: show | set <путь> <число> | exclude <слово> | include <слово> | excludeCategory <кат> | reset');
}
