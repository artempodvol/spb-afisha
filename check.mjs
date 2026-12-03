import { readFileSync } from 'node:fs';
const html = readFileSync('docs/index.html', 'utf8');
console.log('no-image:', (html.match(/no-image/g) || []).length);
const classes = [...new Set([...html.matchAll(/class="(cover[^"]*)"/g)].map(m => m[1]))];
console.log('классы обложек:', JSON.stringify(classes.slice(0, 5)));
console.log('есть img в карточках:', (html.match(/<img src=/g) || []).length);
