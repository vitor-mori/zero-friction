import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { loadConfig, userMaySet, userIgnoredKeys } from '../../scripts/lib/config.mjs';
import { validateConfig } from '../../scripts/config/config.mjs';
import { settingsOf } from '../../scripts/commits/commit-convention.mjs';

const userHome = (content) => {
  const dir = tmp('zf-home-');
  if (content) write(dir, 'config.json', JSON.stringify(content));
  return dir;
};

test('a user file with only worktree.dir gets no warning; other worktree keys are named one by one', () => {
  const root = repo({});
  assert.deepEqual(validateConfig(root, { worktree: { dir: 'C:/Dev/worktrees/{repo}' } }, { layer: 'user' }).warnings, []);
  const w = validateConfig(root, { worktree: { dir: '../wt', portBase: 7000 } }, { layer: 'user' }).warnings;
  assert.equal(w.length, 1);
  assert.match(w[0], /^worktree\.portBase /);
  const cli = run('config/config.mjs', { args: ['validate'], cwd: root, env: { ZF_CONFIG_HOME: userHome({ worktree: { dir: '../wt' } }) } });
  assert.equal(cli.code, 0);
  assert.doesNotMatch(cli.stdout, /warning \(user\)/);
});

test('team rules (files, commits, reuse, evidence.visualChangeGlobs) come only from the project file', () => {
  const home = userHome({ files: { unitTests: false }, commits: { maxHeader: 40 }, reuse: { scan: 'off' }, maxGateAttempts: 7,
    evidence: { visualChangeGlobs: ['nothing'], themes: ['dark'] } });
  const root = repo({ version: 1 });
  const { config, layers } = loadConfig(root, { userFile: path.join(home, 'config.json') });
  assert.equal(config.files.unitTests, true);
  assert.equal(config.commits.maxHeader, 100);
  assert.equal(config.reuse.scan, 'builtin');
  assert.notDeepEqual(config.evidence.visualChangeGlobs, ['nothing']);
  assert.deepEqual(config.evidence.themes, ['dark'], 'the rest of evidence stays personal');
  assert.equal(config.maxGateAttempts, 7, 'maxGateAttempts may stay personal');
  assert.deepEqual(layers[1].dropped.sort(), ['commits', 'evidence.visualChangeGlobs', 'files', 'reuse']);
  assert.deepEqual(userIgnoredKeys({ commits: {}, evidence: { visualChangeGlobs: [], themes: [] }, worktree: { dir: 'x', base: 'head' } }).sort(), ['commits', 'evidence.visualChangeGlobs', 'worktree.base']);
  assert.equal(userMaySet('worktree.dir'), true);
  assert.equal(userMaySet('worktree.base'), false);
  assert.equal(userMaySet('commits.language'), false);
  assert.equal(userMaySet('evidence.visualChangeGlobs'), false);
  assert.equal(userMaySet('evidence.ffmpeg'), true);
  const set = run('config/config.mjs', { args: ['set', 'evidence.visualChangeGlobs', '[]', '--user'], cwd: root, env: { ZF_CONFIG_HOME: home } });
  assert.equal(set.code, 1);
  assert.match(set.stderr, /read only from the project file/);
});

test('ui and designSystem reject keys the schema does not declare, in the lists too', () => {
  const root = repo({});
  const { errors } = validateConfig(root, { ui: { playgrounds: [{ name: 'shell', url: 'x', typo: 1 }], storybookURL: '' }, designSystem: { sources: [{ kind: 'figma', link: 'x' }], tokenfile: '' } });
  assert.ok(errors.some((e) => /ui\.playgrounds\[0\]: unknown key typo/.test(e)));
  assert.ok(errors.some((e) => /^ui: unknown key storybookURL/.test(e)));
  assert.ok(errors.some((e) => /designSystem\.sources\[0\]: unknown key link/.test(e)));
  assert.ok(errors.some((e) => /^designSystem: unknown key tokenfile/.test(e)));
});

test('keys with code defaults are in the template, so get finds them', () => {
  const root = repo({ version: 1 });
  for (const [key, want] of [['addons.ffmpeg.enabled', 'auto'], ['evidence.jpegQuality', '80'], ['evidence.themeSwitch.by', 'media'], ['worktree.testPortOffset', '1000'], ['worktree.plugins', 'true'], ['worktree.base', 'remote']]) {
    const r = run('config/config.mjs', { args: ['get', key], cwd: root });
    assert.equal(r.code, 0, `${key}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), want, key);
  }
  assert.equal(run('config/config.mjs', { args: ['get', 'worktree.dir'], cwd: root }).code, 0);
});

test('an empty worktree.dir in the project file (copied from the template) keeps the person\'s folder', () => {
  const home = userHome({ worktree: { dir: 'C:/Dev/worktrees/{repo}' } });
  const root = repo({ worktree: { dir: '', portBase: 6100 } });
  const { config } = loadConfig(root, { userFile: path.join(home, 'config.json') });
  assert.equal(config.worktree.dir, 'C:/Dev/worktrees/{repo}');
  assert.equal(loadConfig(repo({ worktree: { dir: '.claude/worktrees' } }), { userFile: path.join(home, 'config.json') }).config.worktree.dir, '.claude/worktrees', 'a project value still wins');
});

test('tracker.project is accepted but reported as not read', () => {
  const r = validateConfig(repo({}), { tracker: { kind: 'jira', project: 'DEV' } });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /tracker\.project is not read/.test(w)));
});

test('commits.maxHeader: the schema minimum (20) is accepted by the check', () => {
  assert.equal(settingsOf({ commits: { maxHeader: 20 } }).maxHeader, 20);
  assert.equal(settingsOf({ commits: { maxHeader: 19 } }).maxHeader, 100);
  assert.ok(validateConfig(repo({}), { commits: { maxHeader: 19 } }).errors.length);
});
