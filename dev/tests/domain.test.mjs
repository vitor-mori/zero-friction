import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, run, PLUGIN } from './helpers.mjs';
import { parseColor, ratio, checkPair, resolveColor } from '../../scripts/ui/contrast.mjs';
import { findAxeSource, summarize } from '../../scripts/ui/a11y-scan.mjs';

const DOMAIN = ['building-ai-features', 'composing-screens', 'designing-apis', 'instrumenting-services', 'keeping-costs-down', 'keeping-pages-fast', 'making-uis-accessible', 'migrating-databases', 'securing-services', 'working-with-databases'];
const domain = (r) => r.json.stacks.filter((s) => s.kind === 'domain').map((s) => s.skill);
const detect = (root, ...extra) => run('setup/detect-stacks.mjs', { args: ['--json', '--root', root, ...extra] });

test('every domain pack says kind domain, when to suggest it, and has a references folder linked from SKILL.md when present', () => {
  const dir = path.join(PLUGIN, 'stacks');
  const found = fs.readdirSync(dir).filter((d) => JSON.parse(fs.readFileSync(path.join(dir, d, 'stack.json'), 'utf8')).kind === 'domain').sort();
  assert.deepEqual(found, DOMAIN);
  for (const p of found) {
    const s = JSON.parse(fs.readFileSync(path.join(dir, p, 'stack.json'), 'utf8'));
    assert.ok(s.suggest && s.suggest.length > 20, `${p} suggest`);
    const md = fs.readFileSync(path.join(dir, p, 'SKILL.md'), 'utf8');
    assert.match(md, /## This project/);
    assert.match(md, /## Suggestions/, `${p} offers suggestions with their cost instead of imposing them`);
    const refs = path.join(dir, p, 'references');
    if (fs.existsSync(refs)) for (const f of fs.readdirSync(refs)) assert.ok(md.includes(`references/${f}`), `${p} links ${f}`);
  }
});

test('a UI project gets the accessibility, composition and performance packs', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ dependencies: { react: '20.0.0', 'react-dom': '20.0.0' } }));
  write(root, 'src/App.tsx', 'export const App = () => <main />;\n');
  const r = detect(root);
  assert.deepEqual(domain(r), ['composing-screens', 'keeping-pages-fast', 'making-uis-accessible']);
  assert.ok(r.json.stacks.every((s) => s.installed === false));
});

test('a Spring service with Flyway gets API, security, observability and migration packs, and no UI packs', () => {
  const root = tmp();
  write(root, 'pom.xml', '<project><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency><dependency><artifactId>flyway-core</artifactId></dependency></dependencies></project>');
  write(root, 'src/main/resources/db/migration/V1__init.sql', 'create table orders (id bigint primary key);\n');
  const d = domain(detect(root));
  for (const s of ['designing-apis', 'migrating-databases', 'securing-services', 'instrumenting-services']) assert.ok(d.includes(s), s);
  assert.ok(!d.includes('making-uis-accessible'));
});

test('a plain library with no screens and no service gets no domain pack', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ name: 'math-utils', devDependencies: { typescript: '6.0.0' } }));
  write(root, 'src/index.ts', 'export const add = (a: number, b: number) => a + b;\n');
  assert.deepEqual(domain(detect(root)), []);
});

test('--not-installed drops packs the project already has, and --kind filters', () => {
  const root = tmp();
  write(root, 'package.json', JSON.stringify({ dependencies: { vue: '4.0.0' } }));
  write(root, 'src/App.vue', '<template><main /></template>\n');
  write(root, '.claude/skills/making-uis-accessible/SKILL.md', '---\nname: making-uis-accessible\n---\n');
  const all = detect(root);
  assert.equal(all.json.stacks.find((s) => s.skill === 'making-uis-accessible').installed, true);
  const left = detect(root, '--not-installed', '--kind', 'domain');
  assert.ok(!domain(left).includes('making-uis-accessible'));
  assert.ok(left.json.stacks.every((s) => s.kind === 'domain' && !s.installed));
  const human = run('setup/detect-stacks.mjs', { args: ['--root', root, '--not-installed'] }).stdout;
  assert.match(human, /composing-screens \[domain\]/);
});

test('contrast: colors, ratios and thresholds match WCAG', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(parseColor('rgb(0 0 0 / 50%)').a, 0.5);
  assert.deepEqual(parseColor('hsl(0, 100%, 50%)'), { r: 255, g: 0, b: 0, a: 1 });
  assert.equal(parseColor('not-a-color'), null);
  assert.equal(ratio(parseColor('#000'), parseColor('#fff')).ratio, 21);
  assert.equal(checkPair({ fg: '#777', bg: '#fff' }).pass, false);
  assert.equal(checkPair({ fg: '#767676', bg: '#fff' }).pass, true);
  assert.equal(checkPair({ fg: '#777', bg: '#fff', size: 'large' }).pass, true);
  assert.equal(checkPair({ fg: '#767676', bg: '#fff' }, { level: 'AAA' }).pass, false);
  assert.equal(checkPair({ fg: '#999', bg: '#fff', size: 'ui' }).pass, false);
  assert.deepEqual(resolveColor('var(--text, #000)', {}), parseColor('#000'));
  assert.equal(resolveColor('var(--a)', { '--a': 'var(--a)' }), null, 'a cycle does not loop');
});

test('contrast CLI: pairs file with CSS custom properties, exit codes', () => {
  const root = tmp();
  const css = write(root, 'tokens.css', ':root { --text-muted: #8a8a8a; /* gray */ --surface: #ffffff; --text: var(--ink); --ink: #1a1a1a; }\n');
  const pairs = write(root, 'pairs.json', JSON.stringify([{ name: 'muted', fg: 'var(--text-muted)', bg: '--surface' }, { name: 'body', fg: '--text', bg: '--surface' }]));
  const r = run('ui/contrast.mjs', { args: ['--pairs', pairs, '--css', css, '--json'] });
  assert.equal(r.code, 1);
  const rows = r.json.results;
  assert.equal(rows.find((p) => p.name === 'muted').pass, false);
  assert.equal(rows.find((p) => p.name === 'body').pass, true);
  assert.equal(run('ui/contrast.mjs', { args: ['#000', '#fff'] }).code, 0);
  assert.equal(run('ui/contrast.mjs', { args: ['nope', '#fff'] }).code, 2);
});

test('a11y-scan: no axe-core means null, and violations sort by impact', () => {
  assert.equal(findAxeSource(tmp()), null);
  const v = (id, impact) => ({ id, impact, help: id, helpUrl: '', tags: ['wcag2aa', 'cat.color'], nodes: [{ target: ['#a'] }] });
  const rows = summarize([v('region', 'moderate'), v('color-contrast', 'serious'), v('button-name', 'critical')]);
  assert.deepEqual(rows.map((r) => r.id), ['button-name', 'color-contrast', 'region']);
  assert.deepEqual(rows[0].wcag, ['wcag2aa']);
  const root = tmp();
  write(root, '.zero-friction/config.json', '{}');
  assert.equal(run('ui/a11y-scan.mjs', { args: [], cwd: root }).code, 2);
});
