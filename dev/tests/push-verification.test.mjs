// What push.mjs verifies follows fullCheckBeforePush: with a PR pipeline (unset or "auto") the affected checks of the
// branch's files on HEAD's tree, and the full check only when the change reaches what they do not cover.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, DATA } from './helpers.mjs';
import { widePaths, prPipeline, pushVerification } from '../../scripts/delivery/push.mjs';
import { recordAffectedPass, affectedPassed } from '../../scripts/checks/affected/pass.mjs';

// The records this process writes go where the scripts it runs read them.
process.env.CLAUDE_PLUGIN_DATA = DATA;

const logged = (log, name) => `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, '${name}\\n')"`;
const ran = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
const failing = 'node -e "process.exit(1)"';
// The affected check logs the files it got, so a test sees which ran.
const filesLogged = (log) => `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, 'affected ' + process.argv.slice(1).join(' ') + '\\n')"`;

// A repo with origin, a CI file on main (unless ci is false), and the branch DEV-3 checked out.
function project(log, { ci = true, check = null, ...extra } = {}) {
  const config = { gitHost: { kind: 'github', mode: 'pr', baseBranch: 'main' }, commands: { affectedChecks: [check || `${filesLogged(log)} {files}`], fullCheck: [{ name: 'all', run: logged(log, 'full') }] }, ...extra };
  const root = repo(config);
  if (ci) { write(root, '.github/workflows/ci.yml', 'on: pull_request\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'ci'); }
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  return root;
}
const change = (root, file, text = 'export const a = 1;\n') => { write(root, file, text); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work'); };
const push = (root) => run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });

test('with a PR pipeline, a source change needs only the affected checks on HEAD, run once and recorded', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, 'src/a.js');
  const first = push(root);
  assert.equal(first.code, 0, JSON.stringify(first.json));
  assert.equal(first.json.verified.mode, 'affected');
  assert.equal(first.json.verified.how, 'ran');
  assert.equal(first.json.verified.pipeline, '.github/workflows/ci.yml');
  assert.match(first.json.verified.summary, /affected checks ran on this tree.*the PR pipeline \(\.github\/workflows\/ci\.yml\) runs the full suite/);
  assert.deepEqual(ran(log), ['affected src/a.js'], 'no full check');
  const again = push(root);
  assert.equal(again.code, 0);
  assert.equal(again.json.verified.how, 'recorded');
  assert.deepEqual(ran(log), ['affected src/a.js'], 'the recorded pass is not run again');
  change(root, 'src/b.js');
  recordAffectedPass(root, ['src/a.js'], git(root, 'rev-parse', 'HEAD^{tree}'));
  fs.writeFileSync(log, '');
  const part = push(root);
  assert.equal(part.code, 0); assert.equal(part.json.verified.how, 'ran');
  assert.deepEqual(ran(log), ['affected src/b.js'], 'only the file the recorded pass did not cover ran');
  const text = run('delivery/push.mjs', { args: ['--dry-run'], cwd: root });
  assert.match(text.stdout, /Verified before the push: the affected checks passed on this tree \(recorded\)/);
});

test('with a PR pipeline, a lockfile, workspace config or build config still asks for the full check', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  for (const file of ['pnpm-lock.yaml', 'nx.json', 'libs/ui/vite.config.ts', 'libs/ui/project.json', '.github/workflows/ci.yml']) {
    const root = project(log);
    change(root, file, `# ${file}\n`);
    const r = push(root);
    assert.equal(r.code, 1, file);
    assert.equal(r.json.verified.mode, 'full', file);
    assert.equal(r.json.verified.wide[0].file, file);
    assert.match(r.json.problems.join(' '), /full check \(commands\.fullCheck\) has not passed/);
  }
});

test('with a PR pipeline, a file whose project lists no affected checks, or a deleted file, asks for the full check', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const config = { commands: { affectedChecks: [] }, projects: [{ path: 'libs/ui', commands: { affectedChecks: ['lint {files}'] } }] };
  assert.deepEqual(widePaths(tmp(), config, ['libs/ui/a.ts']).map((w) => w.file), ['libs/ui/a.ts'], 'deleted: not on disk');
  const root = project(log, { check: 'x' });
  write(root, 'libs/ui/a.ts', '1\n'); write(root, 'apps/b.ts', '1\n');
  assert.deepEqual(widePaths(root, config, ['libs/ui/a.ts', 'apps/b.ts', 'docs/x.md', '.claude/settings.json']).map((w) => [w.file, w.why]), [['apps/b.ts', 'its project lists no affected checks']]);
});

test('without a PR pipeline, or with fullCheckBeforePush true, the full check is asked as before; false asks none', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const noCi = project(log, { ci: false });
  change(noCi, 'src/a.js');
  assert.equal(prPipeline(noCi, { gitHost: { kind: 'github' } }), null);
  const a = push(noCi);
  assert.equal(a.code, 1); assert.equal(a.json.verified.mode, 'full'); assert.match(a.json.verified.why, /no PR pipeline/);
  const branchOnly = project(log, { gitHost: { kind: 'github', mode: 'branch-only' } });
  change(branchOnly, 'src/a.js');
  assert.equal(push(branchOnly).json.verified.mode, 'full', 'branch-only opens no PR');
  const forced = project(log, { fullCheckBeforePush: true });
  change(forced, 'src/a.js');
  assert.equal(push(forced).json.verified.mode, 'full');
  const never = project(log, { fullCheckBeforePush: false });
  change(never, 'src/a.js');
  const n = push(never);
  assert.equal(n.code, 0); assert.equal(n.json.verified.mode, 'none');
  const auto = project(log, { fullCheckBeforePush: 'auto' });
  change(auto, 'src/a.js');
  const au = push(auto);
  assert.equal(au.code, 0, JSON.stringify(au.json)); assert.equal(au.json.verified.mode, 'affected', '"auto" is the default');
  assert.deepEqual(ran(log).filter((x) => x === 'full'), [], 'a dry run never ran the full check');
});

test('with a PR pipeline, a failing affected check or files on disk that differ from HEAD hold the push', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const bad = project(log, { check: `${failing} {files}` });
  change(bad, 'src/a.js');
  const f = push(bad);
  assert.equal(f.code, 1); assert.match(f.json.problems.join(' '), /affected checks failed on HEAD's tree/);
  const dirty = project(log);
  change(dirty, 'src/a.js');
  write(dirty, 'src/a.js', 'export const a = 2;\n');
  const d = push(dirty);
  assert.equal(d.code, 1); assert.match(d.json.problems.join(' '), /src\/a\.js differ from HEAD, which is what the push sends/);
  assert.deepEqual(ran(log), [], 'nothing ran on a tree the push does not send');
  const wip = run('delivery/push.mjs', { args: ['--json', '--dry-run', '--wip'], cwd: dirty });
  assert.equal(wip.code, 0); assert.equal(wip.json.verified.mode, 'skipped');
});

test('with a PR pipeline, a change no check reads runs nothing', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  change(root, '.claude/settings.json', '{}\n');
  const r = push(root);
  assert.equal(r.code, 0, JSON.stringify(r.json)); assert.equal(r.json.verified.how, 'none');
  assert.match(r.json.verified.summary, /no affected check reads the changed files/);
  assert.deepEqual(ran(log), []);
  assert.equal(pushVerification(root, { fullCheckBeforePush: false }).full, false);
});

test('the affected pass record covers one tree and the files it names', () => {
  const root = repo({});
  const tree = git(root, 'rev-parse', 'HEAD^{tree}');
  recordAffectedPass(root, ['a.js'], tree);
  recordAffectedPass(root, ['b.js'], tree);
  assert.ok(affectedPassed(root, tree, ['a.js', 'b.js']), 'the same tree adds its files');
  assert.ok(!affectedPassed(root, tree, ['c.js']));
  recordAffectedPass(root, ['c.js'], 'other');
  assert.ok(!affectedPassed(root, tree, ['a.js']), 'another tree replaces it');
});

test('with a PR pipeline and a change the affected checks cover, ready.mjs does not ask for the full check; a lockfile change does', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = project(log);
  const dir = '.zero-friction/deliveries/d1';
  write(root, `${dir}/plan.md`, '# d1 D1\n\nReason: r\n\n## Blocks\n\n### main\n- [x] a (check: x)\n\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nNext step: n\n');
  write(root, 'libs/ui/a.ts', 'export const a = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'a');
  let r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(!r.json.items.some((i) => i.kind === 'full check'), JSON.stringify(r.json.items));
  write(root, 'pnpm-lock.yaml', 'lockfileVersion: 9\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'lock');
  r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(r.json.items.some((i) => i.kind === 'full check'), JSON.stringify(r.json.items));
});
