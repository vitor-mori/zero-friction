import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { matches } from '../../scripts/lib/glob.mjs';
import { loadConfig, findProjectRoot, deepMerge } from '../../scripts/lib/config.mjs';
import { parseArgs } from '../../scripts/lib/args.mjs';
import { readBlock, parseFields, hasPending } from '../../scripts/lib/delivery.mjs';
import { appendHistoryRow, tableRows, HEADINGS } from '../../scripts/lib/specs.mjs';
import { repo, write, tmp } from './helpers.mjs';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { shellQuote } from '../../scripts/lib/run.mjs';

test('glob matches **, *, braces and base names', () => {
  assert.ok(matches('**/*.{ts,scss}', 'projects/ui/button.component.ts'));
  assert.ok(matches('**/*.{ts,scss}', 'a.scss'));
  assert.ok(!matches('**/*.ts', 'a.tsx'));
  assert.ok(matches('src/*.js', 'src/a.js'));
  assert.ok(!matches('src/*.js', 'src/x/a.js'));
  assert.ok(matches('.env', 'apps/web/.env'));
  assert.ok(matches('projects/ui/**', 'projects/ui/select/select.ts'));
});

test('project root is the folder with the config, found from a subfolder', () => {
  const root = repo({ version: 1 });
  write(root, 'a/b/c.txt', 'x');
  assert.equal(findProjectRoot(path.join(root, 'a/b')), root);
});

test('without config, commands are empty so template examples never run', () => {
  const root = repo();
  const { configured, config } = loadConfig(root);
  assert.equal(configured, false);
  assert.deepEqual(config.commands.affectedChecks, []);
  assert.deepEqual(config.commands.lintFile, {});
});

test('project config merges over defaults but replaces command maps', () => {
  const root = repo({ commands: { lintFile: { '**/*.js': 'x {file}' } }, staleDeliveryDays: 9 });
  const { config } = loadConfig(root);
  assert.deepEqual(config.commands.lintFile, { '**/*.js': 'x {file}' });
  assert.equal(config.staleDeliveryDays, 9);
  assert.equal(config.paths.specs, 'docs/specs');
  assert.deepEqual(deepMerge({ a: { b: 1, c: 2 } }, { a: { c: 3 } }), { a: { b: 1, c: 3 } });
});

test('invalid config JSON is reported', () => {
  const root = repo();
  write(root, '.zero-friction/config.json', '{ nope');
  assert.throws(() => loadConfig(root), /Invalid JSON/);
});

test('args parser handles flags, values and positionals', () => {
  const { _, flags } = parseArgs(['id', 'Title', '--specs', 'a,b', '--json', '--x=1'], ['json']);
  assert.deepEqual(_, ['id', 'Title']);
  assert.equal(flags.specs, 'a,b');
  assert.equal(flags.json, true);
  assert.equal(flags.x, '1');
});

test('block files parse, including multi-line pending decisions', () => {
  const dir = tmp();
  const f = write(dir, 'select.md', '# Block: select\n\nStatus: needs-decision\nSummary: Moved the border.\nPending decisions:\n1. Radius 4 or 6? (recommend 4)\nNext step: change select.scss\nFiles: a.scss, b.ts\nPublic API changed: yes: new input `radius`\n');
  const b = readBlock(f);
  assert.equal(b.status, 'needs-decision');
  assert.match(b.pendingDecisions, /Radius 4 or 6/);
  assert.deepEqual(b.files, ['a.scss', 'b.ts']);
  assert.equal(b.publicApiChanged, true);
  assert.equal(hasPending('none'), false);
  assert.equal(hasPending('Nenhuma'), false);
  assert.equal(parseFields('Status: done\n').Status, 'done');
});

test('history rows append to an English or Portuguese History table', () => {
  const dir = tmp();
  const en = write(dir, 'en.md', '# Button\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n| 2026-01-01 | a | b | - |\n');
  appendHistoryRow(en, ['2026-12-12', 'red default', 'brand', 'UI-1']);
  assert.equal(tableRows(fs.readFileSync(en, 'utf8'), HEADINGS.history).length, 2);
  const pt = write(dir, 'pt.md', '# Botão\n\n## Histórico\n\n| Data | Mudança | Motivo | Issue |\n|---|---|---|---|\n\n## Outra\n');
  appendHistoryRow(pt, ['2026-12-12', 'x', 'y', '-']);
  const t = fs.readFileSync(pt, 'utf8');
  assert.ok(t.indexOf('| 2026-12-12 | x | y | - |') < t.indexOf('## Outra'));
  const none = write(dir, 'none.md', '# Thing\n');
  appendHistoryRow(none, ['d', 'c', 'r', 'i']);
  assert.match(fs.readFileSync(none, 'utf8'), /## History\n\n\| Date/);
});

test('config ignores a CLAUDE_PLUGIN_ROOT inherited from another plugin', () => {
  const root = repo();
  const other = tmp();
  const r = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(pathToFileURL(path.resolve('scripts/lib/config.mjs')).href)}).then(m => console.log(JSON.stringify(m.loadConfig(${JSON.stringify(root)}).config.paths)))`], { encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_ROOT: other } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).specs, 'docs/specs');
});

test('shellQuote works as a map callback and quotes for the platform shell', () => {
  const quoted = ['a b.js', 'c.js'].map(shellQuote);
  const q = process.platform === 'win32' ? '"' : "'";
  assert.deepEqual(quoted, [`${q}a b.js${q}`, `${q}c.js${q}`]);
});

test('project root found through git compares equal to path.join results', () => {
  const root = repo();
  const found = findProjectRoot(path.join(root));
  assert.equal(found, path.resolve(found));
  assert.ok(path.join(found, 'x').startsWith(found));
});
