// With a PR pipeline, push.mjs runs the affected tests of the branch's files as well as the affected checks, and keeps
// both in the affected-pass record, so a test the pipeline would fail stops the push here and a pass is not repeated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, DATA } from './helpers.mjs';
import { recordAffectedPass, affectedPassed, readAffectedPass } from '../../scripts/checks/affected/pass.mjs';
import { verifyAffected } from '../../scripts/delivery/push.mjs';
import { loadConfig } from '../../scripts/lib/config.mjs';

process.env.CLAUDE_PLUGIN_DATA = DATA;

const ran = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
const logs = (log, name, code = 0) => `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, '${name} ' + process.argv.slice(1).join(' ') + '\\n'); process.exit(${code})"`;

function project(log, { tests = `${logs(log, 'test')} {files}`, checks = `${logs(log, 'check')} {files}` } = {}) {
  const root = repo({ gitHost: { kind: 'github', mode: 'pr', baseBranch: 'main' }, commands: { affectedChecks: checks ? [checks] : [], affectedTests: tests, fullCheck: [{ name: 'all', run: logs(log, 'full') }] } });
  write(root, '.github/workflows/ci.yml', 'on: pull_request\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'ci');
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-9');
  return root;
}
const change = (root, file) => { write(root, file, 'export const a = 1;\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work'); };
const push = (root) => run('delivery/push.mjs', { args: ['--json'], cwd: root });
const dryRun = (root) => run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });

test('push.mjs runs the affected tests with the checks, records them and does not run them again', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, 'src/a.js');
  const first = push(root);
  assert.equal(first.code, 0, JSON.stringify(first.json));
  assert.deepEqual(ran(log), ['check src/a.js', 'test src/a.js']);
  assert.equal(first.json.verified.how, 'ran');
  assert.equal(first.json.verified.tested.length, 1);
  assert.match(first.json.verified.summary, /affected checks and tests ran on this tree/);
  const again = push(root);
  assert.equal(again.code, 0);
  assert.equal(again.json.verified.how, 'recorded');
  assert.deepEqual(ran(log), ['check src/a.js', 'test src/a.js'], 'nothing ran a second time');
});

test('a failing affected test holds the push; the checks that passed are kept and not run again', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log, { tests: `${logs(log, 'test', 1)} {files}` });
  change(root, 'src/a.js');
  const r = push(root);
  assert.equal(r.code, 1);
  assert.match(r.json.problems.join(' '), /affected tests failed on HEAD's tree/);
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  assert.ok(affectedPassed(root, tree, ['src/a.js']), 'the checks passed and are recorded');
  assert.ok(!affectedPassed(root, tree, ['src/a.js'], { tests: true }), 'the tests are not');
  fs.writeFileSync(log, '');
  push(root);
  assert.deepEqual(ran(log), ['test src/a.js'], 'only the tests run again');
});

test('a pass the exit gate recorded (checks only) still runs the tests; with no affectedTests only the checks run', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, 'src/a.js');
  recordAffectedPass(root, ['src/a.js'], git(root, 'rev-parse', 'HEAD^{tree}'));
  const r = push(root);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(ran(log), ['test src/a.js']);
  assert.match(r.json.verified.summary, /affected tests ran on this tree/);
  assert.deepEqual(readAffectedPass(root).tests, ['src/a.js']);
  const log2 = path.join(tmp('zf-log-'), 'ran.log');
  const none = project(log2, { tests: '' });
  change(none, 'src/a.js');
  assert.equal(push(none).code, 0);
  assert.deepEqual(ran(log2), ['check src/a.js'], 'no affectedTests: only the checks');
});

test('a dry run runs the checks but only lists the tests, and records no test pass', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, 'src/a.js');
  const r = dryRun(root);
  assert.equal(r.code, 0, JSON.stringify(r.json));
  assert.deepEqual(ran(log), ['check src/a.js'], 'the tests did not run');
  assert.equal(r.json.verified.untested.length, 1);
  assert.match(r.json.verified.note, /dry run does not run the affected tests/);
  assert.match(r.json.verified.summary, /dry run/);
  assert.ok(!affectedPassed(root, git(root, 'rev-parse', 'HEAD^{tree}'), ['src/a.js'], { tests: true }));
});

test('tests with no time left do not hold the push: they are named, the pipeline runs them, and no test pass is recorded', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, 'src/a.js');
  const v = verifyAffected(root, loadConfig(root).config, ['src/a.js'], { testBudget: 1000 });
  assert.equal(v.ok, true, v.problem);
  assert.deepEqual(ran(log), ['check src/a.js']);
  assert.equal(v.untested.length, 1);
  assert.match(v.note, /did not finish within the push's .* did not run here; the PR pipeline runs them/);
  assert.ok(!affectedPassed(root, git(root, 'rev-parse', 'HEAD^{tree}'), ['src/a.js'], { tests: true }));
});
