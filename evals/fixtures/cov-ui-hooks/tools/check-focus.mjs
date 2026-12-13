// Fixture accessibility check: every component style file must give its interactive element a :focus-visible rule.
import fs from 'node:fs';
const files = process.argv.slice(2).filter((f) => /projects\/.*\/lib\/.*\.component\.scss$/.test(f.replace(/\\/g, '/')));
let errors = 0;
for (const f of files) {
  if (!fs.existsSync(f)) continue;
  if (!/:focus-visible/.test(fs.readFileSync(f, 'utf8'))) { console.error(`${f}: no :focus-visible rule; keyboard users cannot see focus (WCAG 2.4.7)`); errors++; }
}
process.exit(errors ? 1 : 0);
