import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run } from './helpers.mjs';
import { enableAutoUpdate } from '../../scripts/setup/enable-autoupdate.mjs';

test('enable-autoupdate keeps an existing marketplace source and other settings', () => {
  const root = repo();
  write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [] }, extraKnownMarketplaces: { 'zero-friction': { source: { source: 'github', repo: 'acme/zf' } } } }));
  const r = run('setup/enable-autoupdate.mjs', { cwd: root });
  assert.equal(r.code, 0, r.stderr);
  const s = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'));
  assert.deepEqual(s.extraKnownMarketplaces['zero-friction'], { source: { source: 'github', repo: 'acme/zf' }, autoUpdate: true });
  assert.equal(s.extraKnownMarketplaces['context-mode'].source.repo, 'mksglu/context-mode');
  assert.equal(s.enabledPlugins['zero-friction@zero-friction'], true);
  assert.deepEqual(s.hooks, { Stop: [] });
});

test('enable-autoupdate needs a source when the marketplace is not declared yet', () => {
  const root = repo();
  assert.equal(run('setup/enable-autoupdate.mjs', { cwd: root }).code, 1);
  assert.equal(run('setup/enable-autoupdate.mjs', { cwd: root, args: ['--repo', 'acme/zf'] }).code, 0);
});

test('enable-autoupdate leaves a plugin the person disabled as disabled', () => {
  const s = enableAutoUpdate({ enabledPlugins: { 'zero-friction@zero-friction': false } }, { source: { source: 'github', repo: 'a/b' } });
  assert.equal(s.enabledPlugins['zero-friction@zero-friction'], false);
});

test('agents-block writes the block from the config paths, replaces it in place and keeps the rest of AGENTS.md', () => {
  const root = repo();
  write(root, '.zero-friction/config.json', JSON.stringify({ paths: { specs: 'documentation/specs/', decisions: 'documentation/adr' }, projects: [{ name: 'kit', path: 'libs/kit', type: 'library', decisions: 'libs/kit/docs/adr' }] }));
  write(root, 'AGENTS.md', '# Agents\n\nHouse rules.\n');
  for (let i = 0; i < 2; i++) assert.equal(run('setup/agents-block.mjs', { cwd: root, args: ['--reference', 'openspec'] }).code, 0);
  const text = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.match(text, /^# Agents\n\nHouse rules\.\n\n<!-- zero-friction:start -->/);
  assert.equal(text.split('zero-friction:start').length, 2);
  assert.match(text, /`documentation\/specs\/<area>\/<subject>\/spec\.md`/);
  assert.match(text, /`documentation\/adr\/`/);
  assert.match(text, /kit \(`libs\/kit`\) keeps its own ADRs in `libs\/kit\/docs\/adr\/`/);
  assert.match(text, /`openspec\/` holds older docs kept as reference/);
  assert.doesNotMatch(text, /\{\{/);
  write(root, 'AGENTS.md', 'x\n<!-- zero-friction:start -->\nold\n');
  assert.equal(run('setup/agents-block.mjs', { cwd: root }).code, 1);
});
