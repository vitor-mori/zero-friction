import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { repo, write, git, run, tmp, PLUGIN } from './helpers.mjs';
import { worktreeWork } from '../../scripts/lib/worktrees/finish.mjs';

const D = '.zero-friction/deliveries';
const SCRIPT = path.join(PLUGIN, 'scripts', 'delivery', 'strip-deliveries.mjs');

function plan(root, id = 'DLV-7') {
  write(root, `${D}/${id}/plan.md`, `# ${id} Outline\n\nSpecs: components/select\n\n## Blocks\n\n- [x] a\n\n## State (updated at every stop)\n\nSummary: done.\nPending decisions: none\nNext step: deliver\n`);
  write(root, `${D}/${id}/evidence/after.png`, 'png');
}

test('strip-deliveries: nothing in git exits 0; a dry run lists the files and removes nothing', () => {
  const root = repo({ deliveriesInGit: true, deliveriesOnMerge: 'pipeline' });
  const none = run('delivery/strip-deliveries.mjs', { args: ['--json'], cwd: root });
  assert.equal(none.code, 0); assert.equal(none.json.action, 'none');
  plan(root); write(root, 'src/a.ts', 'export const a = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'work with plan');
  const dry = run('delivery/strip-deliveries.mjs', { args: ['--dry-run', '--json'], cwd: root });
  assert.equal(dry.code, 0); assert.equal(dry.json.action, 'would-remove');
  assert.deepEqual(dry.json.files.sort(), [`${D}/DLV-7/evidence/after.png`, `${D}/DLV-7/plan.md`]);
  assert.ok(fs.existsSync(path.join(root, D, 'DLV-7', 'plan.md')));
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('strip-deliveries: removes only the delivery folder, staged by default, or in its own commit with --commit', () => {
  const root = repo({});
  plan(root); write(root, 'src/a.ts', 'export const a = 1;\n'); write(root, '.zero-friction/config.json', '{}\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'merge');
  const staged = run('delivery/strip-deliveries.mjs', { args: ['--json'], cwd: root });
  assert.equal(staged.code, 0); assert.equal(staged.json.action, 'staged');
  assert.ok(!fs.existsSync(path.join(root, D)));
  assert.ok(fs.existsSync(path.join(root, 'src/a.ts')) && fs.existsSync(path.join(root, '.zero-friction/config.json')));
  assert.deepEqual(git(root, 'diff', '--cached', '--name-only').split('\n').sort(), [`${D}/DLV-7/evidence/after.png`, `${D}/DLV-7/plan.md`]);
  git(root, 'reset', '-q', '--hard');

  // Another staged change (a release bump) is left staged, outside the strip commit.
  write(root, 'package.json', '{"version":"2.0.0"}\n'); git(root, 'add', 'package.json');
  const done = run('delivery/strip-deliveries.mjs', { args: ['--commit', 'chore: remove delivery folders [skip ci]', '--json'], cwd: root });
  assert.equal(done.code, 0, done.stderr); assert.equal(done.json.action, 'committed');
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'chore: remove delivery folders [skip ci]');
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), [`${D}/DLV-7/evidence/after.png`, `${D}/DLV-7/plan.md`]);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'package.json');
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--json'], cwd: root }).json.action, 'none');
});

test('strip-deliveries --branch acts only on that branch, reading the CI variable when the checkout is detached', () => {
  const root = repo({});
  plan(root); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'merge');
  const other = run('delivery/strip-deliveries.mjs', { args: ['--branch', 'master', '--json'], cwd: root });
  assert.equal(other.code, 0); assert.equal(other.json.action, 'skipped');
  assert.ok(fs.existsSync(path.join(root, D, 'DLV-7', 'plan.md')));
  git(root, 'checkout', '-q', '--detach');
  const ci = run('delivery/strip-deliveries.mjs', { args: ['--branch', 'master', '--dry-run', '--json'], cwd: root, env: { BITBUCKET_BRANCH: 'master', GITHUB_REF_NAME: '' } });
  assert.equal(ci.json.action, 'would-remove');
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--commit'], cwd: root }).code, 2, 'a commit needs its message');
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--path', 'src'], cwd: root }).code, 2, 'no other path can be named');
});

test('strip-deliveries --install copies the script byte for byte; the copy runs with no plugin around it', () => {
  const root = repo({});
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--installed'], cwd: root }).code, 1);
  const dry = run('delivery/strip-deliveries.mjs', { args: ['--install', '--dry-run', '--json'], cwd: root });
  assert.equal(dry.json.state, 'missing'); assert.equal(dry.json.written, false);
  const ins = run('delivery/strip-deliveries.mjs', { args: ['--install', '--json'], cwd: root });
  assert.equal(ins.json.written, true);
  const copy = path.join(root, '.zero-friction', 'bin', 'strip-deliveries.mjs');
  assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(SCRIPT, 'utf8'));
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--installed'], cwd: root }).code, 0);
  // The copy, run from a clone in a folder with no plugin and no CLAUDE_PLUGIN_ROOT, removes the folder.
  plan(root); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'merge');
  const clone = path.join(tmp(), 'clone');
  git(root, 'clone', '-q', root, clone);
  const env = { ...process.env }; delete env.CLAUDE_PLUGIN_ROOT;
  const r = spawnSync(process.execPath, ['.zero-friction/bin/strip-deliveries.mjs', '--commit', 'chore: strip [skip ci]'], { cwd: clone, encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(clone, D)));
  fs.writeFileSync(copy, '// changed\n');
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--installed', '--json'], cwd: root }).json.state, 'outdated');
});

test('close-plan with deliveriesOnMerge pipeline: --check lets the PR carry the plan, closing leaves the committed folder', () => {
  const root = repo({ deliveriesInGit: true, deliveriesOnMerge: 'pipeline' });
  plan(root); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'plan');
  const check = run('delivery/close-plan.mjs', { args: ['--check'], cwd: root });
  assert.equal(check.code, 0); assert.match(check.stdout, /pipeline after the merge/);
  const closed = run('delivery/close-plan.mjs', { args: ['DLV-7', '--json', '--force'], cwd: root });
  assert.equal(closed.code, 0, closed.stderr); assert.equal(closed.json.closed, true); assert.equal(closed.json.leftForPipeline, true);
  assert.ok(fs.existsSync(path.join(root, D, 'DLV-7', 'plan.md')));
  assert.equal(git(root, 'status', '--porcelain'), '', 'no staged deletion left behind');

  // before-pr (the default) still holds the PR and removes the folder.
  const before = repo({ deliveriesInGit: true });
  plan(before); git(before, 'add', '-A'); git(before, 'commit', '-q', '-m', 'plan');
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: before }).code, 1);
});

test('a worktree whose work landed counts as landed even though the merge pipeline took its delivery folder out of the base', () => {
  const root = repo({ deliveriesInGit: true, deliveriesOnMerge: 'pipeline', gitHost: { baseBranch: 'main' } });
  git(root, 'checkout', '-q', '-b', 'DEV-9');
  plan(root); write(root, 'src/a.ts', 'export const a = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'work');
  git(root, 'checkout', '-q', 'main');
  git(root, 'merge', '-q', '--squash', 'DEV-9'); git(root, 'commit', '-q', '-m', 'squash');
  assert.equal(run('delivery/strip-deliveries.mjs', { args: ['--commit', 'strip [skip ci]'], cwd: root }).code, 0);
  const wt = path.join(tmp(), 'wt');
  git(root, 'worktree', 'add', '-q', wt, 'DEV-9');
  const w = worktreeWork(root, wt, { gitHost: { baseBranch: 'main' } });
  assert.equal(w.kind, 'landed', JSON.stringify(w));
});

test('the setup guide warns that a release tool committing with a pathspec drops a staged removal', () => {
  const guide = fs.readFileSync(path.join(PLUGIN, 'skills/setting-up-projects/references/deliveries-out-of-base.md'), 'utf8');
  // The commands and the flag, not the sentence around them.
  assert.match(guide, /pathspec/);
  assert.match(guide, /`--commit`/);
  assert.match(guide, /git ls-files \.zero-friction\/deliveries/);
});
