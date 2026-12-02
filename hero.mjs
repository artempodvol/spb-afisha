import { readFileSync } from 'node:fs';
import { pickHero, saveImage } from './lib/photo.mjs';

const file = process.argv[2];
if (!file) { console.error('Укажите JSON выпуска'); process.exit(1); }
const digest = JSON.parse(readFileSync(file, 'utf8'));
const hero = await pickHero(digest.selected);
if (!hero) { console.log(''); process.exit(0); }
const path = process.argv[3] || 'out/hero.jpg';
saveImage(hero, path);
console.error(`Фото события: ${hero.event.title}`);
console.log(path);
