import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';

// A repo with a bare origin and a work branch, whose full check fails while src/bad.txt exists.
function withFullCheck() {
  const root = repo({ commands: { fullCheck: [{ name: 'restricted-lint', run: 'node -e "process.exit(require(\'fs\').existsSync(\'src/bad.txt\') ? 1 : 0)"' }] } });
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  return { root, bare };
}

test('full-check stamps a clean tree that passes, and push.mjs asks for that stamp', () => {
  const { root } = withFullCheck();
  write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad');
  const refused = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(refused.code, 1);
  assert.match(refused.json.problems.join(' '), /full check \(commands\.fullCheck\) has not passed on this tree/);
  const failing = run('checks/full-check.mjs', { cwd: root });
  assert.equal(failing.code, 1); assert.match(failing.stdout, /FAIL restricted-lint/);
  git(root, 'rm', '-q', 'src/bad.txt'); write(root, 'src/ok.txt', 'ok\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'fix');
  const passed = run('checks/full-check.mjs', { cwd: root });
  assert.equal(passed.code, 0, passed.stdout); assert.match(passed.stdout, /recorded for this tree/);
  assert.equal(run('checks/full-check.mjs', { args: ['status'], cwd: root }).code, 0);
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 0);
  write(root, 'src/more.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'more');
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 1, 'a new tree needs a new pass');
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--skip-full-check'], cwd: root }).code, 0, 'a work-in-progress push the person asked for');
});

test('on-base runs a command on the branch\'s base in a temporary worktree', () => {
  const { root } = withFullCheck();
  const cmd = 'node -e "process.exit(require(\'fs\').existsSync(\'src/bad.txt\') ? 1 : 0)"';
  write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad');
  const r = run('checks/on-base.mjs', { args: [cmd, '--base', 'main', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr); assert.equal(r.json.ok, true, 'it passes on main: the branch caused it');
  assert.equal(git(root, 'worktree', 'list').split('\n').length, 1, 'the temporary worktree is gone');
  git(root, 'checkout', '-q', 'main'); write(root, 'src/bad.txt', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'bad on main');
  git(root, 'checkout', '-q', 'DEV-3');
  assert.equal(run('checks/on-base.mjs', { args: [cmd, '--base', 'main'], cwd: root }).code, 1, 'fails on the base too');
});

test('a gate a decision record sets holds the push until the step is recorded as done', () => {
  const root = repo({ gates: [{ name: 'model-eval', paths: ['libs/ai/guide/**'], step: 'run the model evaluation before changing what the model reads', decision: 'docs/adr/0038-eval.md' }] });
  const bare = tmp('zf-origin-'); git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare); git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-4');
  write(root, 'libs/ai/other.ts', 'x\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'other');
  assert.equal(run('checks/gates.mjs', { args: ['check'], cwd: root }).code, 0, 'no gate reached');
  write(root, 'libs/ai/guide/form.md', 'new text\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'guide');
  const check = run('checks/gates.mjs', { args: ['check', '--json'], cwd: root });
  assert.equal(check.code, 1); assert.deepEqual(check.json.map((g) => [g.name, g.files]), [['model-eval', ['libs/ai/guide/form.md']]]);
  const refused = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(refused.code, 1); assert.match(refused.json.problems.join(' '), /gate model-eval \(docs\/adr\/0038-eval\.md\)/);
  assert.equal(run('checks/gates.mjs', { args: ['done', 'model-eval'], cwd: root }).code, 2, '--by is required');
  assert.equal(run('checks/gates.mjs', { args: ['done', 'model-eval', '--by', 'Vitor'], cwd: root }).code, 0);
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 0);
  const forFile = run('config/config.mjs', { args: ['for', 'libs/ai/guide/form.md', '--json'], cwd: root });
  assert.equal(forFile.json?.gates?.[0]?.name, 'model-eval', forFile.stdout);
});
