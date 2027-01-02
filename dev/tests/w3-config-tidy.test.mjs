// config.mjs tidy lists the project file's keys equal to the template's value (setup leaves them out, so a template
// change still reaches the project) and removes them with --write; validate warns about them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, run, write, tmp } from './helpers.mjs';
import { tidyKeys, tidied } from '../../scripts/config/config.mjs';

const TPL = { version: 1, paths: { specs: 'docs/specs', decisions: 'docs/adr' }, commands: { affectedTests: '' }, tagRules: {}, gitHost: { kind: 'none', baseBranch: 'main' }, stackSkills: {}, worktree: { dir: '' } };

test('tidyKeys finds leaves equal to the template, keeps commands, version and keys the user file sets otherwise', () => {
  const raw = { version: 1, paths: { specs: 'docs/specs', decisions: 'decisions' }, commands: { affectedTests: '' }, tagRules: {}, gitHost: { kind: 'github', baseBranch: 'main' }, worktree: { dir: '' }, stackSkills: { 'libs/**/*.ts': 'x' } };
  const keys = tidyKeys(raw, TPL, { worktree: { dir: '~/wt' } });
  assert.deepEqual(keys.map((k) => k.key), ['paths.specs', 'tagRules', 'gitHost.baseBranch']);
  assert.deepEqual(tidied(raw, keys), { version: 1, paths: { decisions: 'decisions' }, commands: { affectedTests: '' }, gitHost: { kind: 'github' }, worktree: { dir: '' }, stackSkills: { 'libs/**/*.ts': 'x' } });
  assert.deepEqual(tidied({ paths: { specs: 'docs/specs' } }, tidyKeys({ paths: { specs: 'docs/specs' } }, TPL)), {}, 'an object left empty goes too');
});

test('config.mjs tidy lists, --write removes, and validate warns', () => {
  const root = repo({ version: 1, paths: { specs: 'docs/specs', backlog: 'notes' }, gitHost: { kind: 'github', mode: 'pr', baseBranch: 'main' }, commands: { affectedChecks: [] } });
  const file = path.join(root, '.zero-friction/config.json');
  const list = run('config/config.mjs', { args: ['tidy', '--json'], cwd: root });
  assert.equal(list.code, 0, list.stderr);
  assert.deepEqual(list.json.keys.map((k) => k.key), ['paths.specs', 'gitHost.baseBranch']);
  assert.equal(list.json.removed, false);
  const v = run('config/config.mjs', { args: ['validate', '--json'], cwd: root });
  assert.ok(v.json.warnings.some((w) => /2 key\(s\) equal the template's value.*paths\.specs, gitHost\.baseBranch.*tidy --write/.test(w)), v.stdout);
  const w = run('config/config.mjs', { args: ['tidy', '--write'], cwd: root });
  assert.equal(w.code, 0);
  assert.match(w.stdout, /removed 2 key\(s\)/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, paths: { backlog: 'notes' }, gitHost: { kind: 'github', mode: 'pr' }, commands: { affectedChecks: [] } });
  assert.match(run('config/config.mjs', { args: ['tidy'], cwd: root }).stdout, /No key of the project file equals/);
  assert.ok(!run('config/config.mjs', { args: ['validate', '--json'], cwd: root }).json.warnings.some((x) => /template's value/.test(x)));
});

test('a project key the user file sets to another value stays: the project value overrides it', () => {
  const root = repo({ languages: { specs: '' } });
  const home = tmp('zf-user-');
  write(home, 'config.json', JSON.stringify({ languages: { specs: 'pt-BR' } }));
  const r = run('config/config.mjs', { args: ['tidy', '--json'], cwd: root, env: { ZF_CONFIG_HOME: home } });
  assert.deepEqual(r.json.keys, []);
  assert.deepEqual(run('config/config.mjs', { args: ['tidy', '--json'], cwd: root }).json.keys.map((k) => k.key), ['languages.specs'], 'without that user value it goes');
});

test('telemetry stays: consent reads the project file itself, and its enabled: false is a veto', () => {
  const raw = { telemetry: { enabled: false }, paths: { specs: 'docs/specs' } };
  const keys = tidyKeys(raw, { telemetry: { enabled: false }, paths: { specs: 'docs/specs' } });
  assert.deepEqual(keys.map((k) => k.key), ['paths.specs']);
  assert.deepEqual(tidied(raw, keys), { telemetry: { enabled: false } });
  const root = repo({ version: 1, telemetry: { enabled: false } });
  assert.deepEqual(run('config/config.mjs', { args: ['tidy', '--json'], cwd: root }).json.keys, []);
});
