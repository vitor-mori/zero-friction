import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, PLUGIN } from './helpers.mjs';
import { commandLines, blockDrift, referencesIn, renderBlock } from '../../scripts/setup/agents-block.mjs';

test('agents-block lists the format-one-file command next to the lint one', () => {
  const text = commandLines({ commands: { lintFile: { '**/*.ts': 'npx oxlint {file}' }, formatFile: { '**/*.{ts,md}': 'npx oxfmt {file}' } } }, null);
  assert.match(text, /- Lint one file: `npx oxlint \{file\}` for `\*\*\/\*\.ts`\./);
  assert.match(text, /- Format one file: `npx oxfmt \{file\}` for `\*\*\/\*\.\{ts,md\}`\./);
});

test('agents-block lists every package script, not the first twelve', () => {
  const root = repo();
  const scripts = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i === 12 ? 'lint:root' : `s${i}`, 'x']));
  write(root, 'package.json', JSON.stringify({ scripts: { ...scripts, prebuild: 'x' } }));
  const text = commandLines({ commands: {} }, root);
  assert.match(text, /lint:root/);
  assert.doesNotMatch(text, /prebuild/);
  write(root, 'package.json', JSON.stringify({ scripts: Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`s${i}`, 'x'])) }));
  assert.match(commandLines({ commands: {} }, root), /s29, and 4 more \(package\.json\)\./);
});

test('agents-block --check says when the block no longer matches the config, and keeps reference folders', () => {
  const root = repo({ commands: { fullCheck: [{ name: 'lint', run: 'npm run lint' }] } });
  assert.equal(run('setup/agents-block.mjs', { cwd: root, args: ['--reference', 'openspec'] }).code, 0);
  let r = run('setup/agents-block.mjs', { cwd: root, args: ['--check'] });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  write(root, '.zero-friction/config.json', JSON.stringify({ commands: { fullCheck: [{ name: 'lint', run: 'npm run lint' }, { name: 'lint-root', run: 'npm run lint:root' }] } }));
  r = run('setup/agents-block.mjs', { cwd: root, args: ['--check'] });
  assert.equal(r.code, 1);
  assert.equal(r.stdout.trim().split('\n').length, 1, 'one line');
  assert.match(r.stdout, /out of date .*1 line\(s\) to add, 1 to drop.*lint-root/);
  assert.match(r.stdout, /zf\.mjs setup\/agents-block\.mjs/);
  assert.equal(run('setup/agents-block.mjs', { cwd: root }).code, 0, 'a rewrite without --reference');
  const text = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.match(text, /`openspec\/` holds older docs kept as reference/, 'the reference folder stays');
  assert.deepEqual(referencesIn(text), ['openspec']);
  assert.equal(run('setup/agents-block.mjs', { cwd: root, args: ['--check'] }).code, 0);
});

test('blockDrift names a missing block, an old shim and ignores what a formatter changes', () => {
  const root = repo({});
  const config = { paths: {}, commands: {} };
  assert.match(blockDrift(root, config).line, /has no zero-friction block/);
  write(root, 'AGENTS.md', renderBlock(config, [], root).replace(/\n/g, '\r\n').replace(/\r\n(- )/, '\r\n\r\n$1'));
  assert.match(blockDrift(root, config).line, /zf\.mjs is missing/);
  write(root, '.zero-friction/bin/zf.mjs', fs.readFileSync(path.join(PLUGIN, 'scripts/setup/templates/zf.mjs'), 'utf8'));
  assert.equal(blockDrift(root, config), null);
  write(root, '.zero-friction/bin/zf.mjs', '// old\n');
  assert.match(blockDrift(root, config).line, /zf\.mjs is older/);
});
