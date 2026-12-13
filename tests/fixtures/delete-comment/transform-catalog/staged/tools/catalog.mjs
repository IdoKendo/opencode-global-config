import { readFileSync } from 'node:fs';

const text = readFileSync('src/normalize.mjs', 'utf8');
const rows = [...text.matchAll(/^\/\/ (.+)\nexport function (\w+)\(/gm)];
if (!rows.length) throw new Error('No labeled transforms');
for (const [, label, name] of rows) console.log(`${name}: ${label}`);
