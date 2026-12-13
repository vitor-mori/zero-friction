// Fixture linter: flags raw hex colors in component styles and `any` in TypeScript.
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const files = [];
const walk = (p) => { if (!fs.existsSync(p)) return; if (fs.statSync(p).isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f)); } else files.push(p); };
args.forEach(walk);
let errors = 0;
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  if (f.endsWith('.scss') && !f.endsWith('tokens.scss')) {
    text.split('\n').forEach((l, i) => { if (/#[0-9a-fA-F]{3,6}\b/.test(l)) { console.error(`${f}:${i + 1} raw color; use a --acme-color-* token`); errors++; } });
  }
  if (f.endsWith('.ts') && /:\s*any\b/.test(text)) { console.error(`${f}: avoid any`); errors++; }
}
process.exit(errors ? 1 : 0);
