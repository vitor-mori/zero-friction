import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { loadConfig, originOf, userConfigDir, PROJECT_ONLY } from '../../scripts/lib/config.mjs';

const userHome = (content) => {
  const dir = tmp('zf-home-');
  if (content) write(dir, 'config.json', JSON.stringify(content));
  return dir;
};

test('user file location: ZF_CONFIG_HOME, APPDATA on Windows, XDG or ~/.config elsewhere', () => {
  assert.equal(userConfigDir({ ZF_CONFIG_HOME: '/x/zf' }, 'linux'), path.resolve('/x/zf'));
  assert.equal(userConfigDir({ APPDATA: 'C:\\Users\\v\\AppData\\Roaming' }, 'win32'), path.join('C:\\Users\\v\\AppData\\Roaming', 'zero-friction'));
  assert.equal(userConfigDir({ XDG_CONFIG_HOME: '/cfg' }, 'linux'), path.join('/cfg', 'zero-friction'));
  assert.match(userConfigDir({ XDG_CONFIG_HOME: 'relative' }, 'linux'), /\.config[\\/]zero-friction$/, 'a relative XDG path is ignored');
});

test('three layers: template < user < project, project wins', () => {
  const home = userHome({ languages: { specs: 'pt-BR', release: 'pt-BR' }, orchestration: { tokenBudget: 500000 }, staleDeliveryDays: 7 });
  const root = repo({ languages: { release: 'en' }, staleDeliveryDays: 2 });
  const { config, layers } = loadConfig(root, { userFile: path.join(home, 'config.json') });
  assert.equal(config.languages.specs, 'pt-BR', 'from the user file');
  assert.equal(config.languages.release, 'en', 'the project wins');
  assert.equal(config.staleDeliveryDays, 2);
  assert.equal(config.orchestration.tokenBudget, 500000);
  assert.equal(config.orchestration.maxParallel, 4, 'objects merge with the template');
  assert.equal(originOf(layers, 'languages.specs').layer, 'user');
  assert.equal(originOf(layers, 'languages.release').layer, 'project');
  assert.deepEqual(originOf(layers, 'languages').alsoFrom, ['user', 'default']);
  assert.equal(originOf(layers, 'maxGateAttempts').layer, 'default');
});

test('project-only keys in the user file are ignored, so one person never changes the team commands', () => {
  const home = userHome({ commands: { lintFile: { '**/*.js': 'rm -rf {file}' } }, gitHost: { kind: 'github' }, maxGateAttempts: 5 });
  const root = repo({ commands: { lintFile: { '**/*.js': 'eslint {file}' } } });
  const { config, layers } = loadConfig(root, { userFile: path.join(home, 'config.json') });
  assert.deepEqual(config.commands.lintFile, { '**/*.js': 'eslint {file}' });
  assert.equal(config.gitHost.kind, 'none');
  assert.equal(config.maxGateAttempts, 5);
  assert.deepEqual(layers[1].dropped.sort(), ['commands', 'gitHost']);
  for (const k of ['commands', 'projects', 'paths', 'tracker', 'gitHost']) assert.ok(PROJECT_ONLY.includes(k));
});

test('user values apply before setup too, and commands stay empty', () => {
  const home = userHome({ languages: { specs: 'pt-BR' } });
  const { configured, config } = loadConfig(repo(), { userFile: path.join(home, 'config.json') });
  assert.equal(configured, false);
  assert.equal(config.languages.specs, 'pt-BR');
  assert.deepEqual(config.commands.affectedChecks, []);
});

test('invalid user JSON names the user file', () => {
  const home = tmp('zf-home-');
  write(home, 'config.json', '{ nope');
  assert.throws(() => loadConfig(repo(), { userFile: path.join(home, 'config.json') }), /Invalid JSON in user config/);
});

test('config.mjs set, get --origin, where, list and validate across layers', () => {
  const home = userHome();
  const env = { ZF_CONFIG_HOME: home };
  const root = repo({ version: 1, languages: { specs: '' } });
  assert.equal(run('config/config.mjs', { cwd: root, env, args: ['set', 'languages.specs', 'pt-BR', '--user'] }).code, 0);
  assert.equal(run('config/config.mjs', { cwd: root, env, args: ['set', 'orchestration.tokenBudget', '800000', '--user'] }).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')), { languages: { specs: 'pt-BR' }, orchestration: { tokenBudget: 800000 } });
  const refused = run('config/config.mjs', { cwd: root, env, args: ['set', 'commands.affectedTests', 'x', '--user'] });
  assert.equal(refused.code, 1); assert.match(refused.stderr, /project file/);
  assert.equal(run('config/config.mjs', { cwd: root, env, args: ['set', 'x', '1'] }).code, 2, 'one layer must be named');

  const v = run('config/config.mjs', { cwd: root, env, args: ['validate', '--json'] });
  assert.match(JSON.stringify(v.json.warnings), /hides your user value/);
  assert.equal(run('config/config.mjs', { cwd: root, env, args: ['unset', 'languages.specs', '--project'] }).code, 0);
  const g = run('config/config.mjs', { cwd: root, env, args: ['get', 'languages.specs', '--origin', '--json'] });
  assert.equal(g.json.value, 'pt-BR'); assert.equal(g.json.layer, 'user'); assert.equal(g.json.file, path.join(home, 'config.json'));
  const plain = run('config/config.mjs', { cwd: root, env, args: ['get', 'orchestration.tokenBudget', '--origin'] });
  assert.match(plain.stdout, /800000\n\(from user: /);
  const w = run('config/config.mjs', { cwd: root, env, args: ['where', '--json'] });
  assert.deepEqual(w.json.map((r) => [r.layer, r.exists]), [['default', true], ['user', true], ['project', true]]);
  const l = run('config/config.mjs', { cwd: root, env, args: ['list', '--origin', '--json'] });
  assert.equal(l.json.find((r) => r.key === 'orchestration.tokenBudget').layer, 'user');
  assert.equal(l.json.find((r) => r.key === 'version').layer, 'project');

  write(home, 'config.json', JSON.stringify({ tracker: { kind: 'jira' } }));
  const uv = run('config/config.mjs', { cwd: root, env, args: ['validate'] });
  assert.equal(uv.code, 0); assert.match(uv.stdout, /warning \(user\): tracker\.kind describes one project/);
  // tracker.url is the person's own: the tracker they trust with their token (evidence/attach.mjs).
  write(home, 'config.json', JSON.stringify({ tracker: { url: 'https://jira.acme.dev' } }));
  assert.doesNotMatch(run('config/config.mjs', { cwd: root, env, args: ['validate'] }).stdout, /tracker/);
});

test('set --project needs a set-up project', () => {
  const r = run('config/config.mjs', { cwd: repo(), env: { ZF_CONFIG_HOME: userHome() }, args: ['set', 'staleDeliveryDays', '4', '--project'] });
  assert.equal(r.code, 1); assert.match(r.stderr, /not set up/);
});
