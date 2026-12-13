#!/usr/bin/env node
// Turns libs/ui/icons/*.svg into libs/ui/src/generated/icons.ts.
import fs from 'node:fs';
const svgs = fs.readdirSync('libs/ui/icons').filter((f) => f.endsWith('.svg')).sort();
fs.mkdirSync('libs/ui/src/generated', { recursive: true });
fs.writeFileSync('libs/ui/src/generated/icons.ts', svgs.map((f) => `export const ${f.replace(/\W|svg$/g, '')} = ${JSON.stringify(fs.readFileSync('libs/ui/icons/' + f, 'utf8').trim())};`).join('\n') + '\n');
console.log(`${svgs.length} icons`);
