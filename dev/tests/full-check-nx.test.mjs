// The full check after a pass in an Nx workspace runs `nx affected` from the tree that passed, keeps each item's time
// and Nx's cache summary, and skips what needs a build that failed. A fake nx (tools/nx.mjs) logs its arguments.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { affectedRun, nxSummary } from '../../scripts/checks/full-check/nx.mjs';
import { skippedBy } from '../../scripts/checks/full-check/skip.mjs';

const FAKE = `import fs from 'node:fs';
fs.appendFileSync(process.env.NX_FAKE_LOG, process.argv.slice(2).join(' ') + '\\n');
console.log('\\x1b[32m ✔  nx run ui:lint  [local cache]\\x1b[0m');
console.log('\\x1b[32m ✔  nx run app:lint  [remote cache]\\x1b[0m');
console.log(' >  NX   Successfully ran target lint for 3 projects');
console.log('Nx read the output from the cache instead of running the command for 2 out of 3 tasks.');
`;

function nxRepo(extra = {}) {
  const log = path.join(tmp('zf-nx-'), 'nx.log');
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'lint', run: 'node tools/nx.mjs run-many -t lint --parallel=3' }, { name: 'other', run: 'node -e "0"' }] }, ...extra });
  write(root, 'nx.json', '{}\n'); write(root, 'tools/nx.mjs', FAKE); write(root, 'libs/ui/a.ts', 'export const a = 1;\n'); write(root, 'libs/ui/project.json', '{"name":"ui"}\n');
  write(root, 'tsconfig.base.json', '{}\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  const fc = (args = []) => run('checks/full-check.mjs', { args: ['--json', ...args], cwd: root, env: { NX_FAKE_LOG: log } });
  const calls = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { root, fc, calls };
}

test('affectedRun rewrites a whole-workspace nx run-many, and leaves scoped runs and chains alone', () => {
  assert.equal(affectedRun('pnpm exec nx run-many -t lint test --parallel=3', 'abc'), 'pnpm exec nx affected -t lint test --parallel=3 --base=abc');
  assert.equal(affectedRun('pnpm nx run-many --targets=build --all', 'abc', 'def'), 'pnpm nx affected --targets=build --base=abc --head=def');
  assert.equal(affectedRun('npx nx run-many -t typecheck', 'b'), 'npx nx affected -t typecheck --base=b');
  assert.equal(affectedRun('NX_DAEMON=false nx run-many -t test', 'b'), 'NX_DAEMON=false nx affected -t test --base=b');
  assert.equal(affectedRun('node node_modules/nx/bin/nx.js run-many -t build', 'b'), 'node node_modules/nx/bin/nx.js affected -t build --base=b');
  for (const r of ['pnpm nx run-many -t lint -p ui', 'nx run-many -t lint --projects=ui', 'nx run-many -t lint && pnpm validate', 'nx run ui:lint', 'pnpm e2e', 'nx run-many --all', 'nx affected -t lint', 'nx run-many -t lint --base=main']) assert.equal(affectedRun(r, 'b'), null, r);
});

test('nxSummary keeps the cache line, the success line and the cache hits, without colours', () => {
  const s = nxSummary('\x1b[1m >  NX   Successfully ran target test for 12 projects\x1b[0m\n ✔  nx run a:test  [local cache]\n ✔  nx run b:test  [remote cache]\n ✔  nx run c:test  [remote cache]\nNx read the output from the cache instead of running the command for 3 out of 12 tasks.\nFlaky tasks can disrupt your CI pipeline. Automatically retry them with Nx Cloud. Learn more at https://nx.dev/ci/features/flaky-tasks');
  assert.deepEqual(s, ['Successfully ran target test for 12 projects', 'Nx read the output from the cache instead of running the command for 3 out of 12 tasks.', 'tasks from cache: 1 local, 2 remote']);
  assert.deepEqual(nxSummary('plain output\n'), []);
});

test('after a pass, a change runs nx affected from the commit that passed, and the time and cache summary are kept', () => {
  const { root, fc, calls } = nxRepo();
  const first = fc();
  assert.equal(first.code, 0, first.stdout);
  assert.deepEqual(calls(), ['run-many -t lint --parallel=3']);
  const lint = first.json.results.find((r) => r.name === 'lint');
  assert.equal(typeof lint.ms, 'number');
  assert.deepEqual(lint.summary, ['Successfully ran target lint for 3 projects', 'Nx read the output from the cache instead of running the command for 2 out of 3 tasks.', 'tasks from cache: 1 local, 1 remote']);
  const head = git(root, 'rev-parse', 'HEAD');
  write(root, 'libs/ui/a.ts', 'export const a = 2;\n');
  const second = fc();
  assert.equal(second.code, 0, second.stdout);
  assert.equal(calls()[1], `affected -t lint --parallel=3 --base=${head}`, 'Nx adds the uncommitted files to base..HEAD');
  assert.equal(second.json.stamped, true); assert.equal(second.json.uncommitted, true);
  assert.equal(second.json.results.find((r) => r.name === 'lint').affected, true);
  const stamp = JSON.parse(fs.readFileSync(path.join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'zero-friction', 'full-check.json'), 'utf8')).main;
  assert.equal(stamp.runs.lint, 'node tools/nx.mjs run-many -t lint --parallel=3', 'the item keeps its own command');
  assert.match(stamp.report.lint.ran, /affected/); assert.equal(stamp.report.lint.summary.length, 3);
  const text = run('checks/full-check.mjs', { args: ['--all'], cwd: root, env: { NX_FAKE_LOG: path.join(tmp('zf-nx-'), 'x.log') } }).stdout;
  assert.match(text, /^pass lint \([\d.]+s\): node tools\/nx\.mjs run-many -t lint --parallel=3\n {4}Nx: Successfully ran target lint for 3 projects/m, '--all runs run-many and prints the summary');
});

test('after an amend took the passing commit off the history, nx affected compares the two trees through commit objects', () => {
  const { root, fc, calls } = nxRepo();
  assert.equal(fc().code, 0);
  write(root, 'libs/ui/a.ts', 'export const a = 3;\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '-m', 'work');
  assert.equal(fc().code, 0);
  const m = calls()[1].match(/^affected -t lint --parallel=3 --base=([0-9a-f]{40}) --head=([0-9a-f]{40})$/);
  assert.ok(m, calls()[1]);
  assert.equal(git(root, 'diff', '--name-only', m[1], m[2]), 'libs/ui/a.ts', 'exactly what changed since the pass');
  assert.equal(git(root, 'merge-base', m[1], m[2]), m[1], 'Nx takes the merge base: it is the base itself');
});

test('nx affected is off with fullCheckAffected false, without nx.json, and for an item whose command changed', () => {
  const off = nxRepo({ fullCheckAffected: false });
  assert.equal(off.fc().code, 0);
  write(off.root, 'libs/ui/a.ts', 'x\n');
  assert.equal(off.fc().code, 0);
  assert.deepEqual(off.calls(), ['run-many -t lint --parallel=3', 'run-many -t lint --parallel=3']);
  const none = nxRepo();
  git(none.root, 'rm', '-q', 'nx.json'); git(none.root, 'commit', '-qm', 'no nx');
  assert.equal(none.fc().code, 0);
  write(none.root, 'libs/ui/a.ts', 'x\n');
  assert.equal(none.fc().code, 0);
  assert.deepEqual(none.calls(), ['run-many -t lint --parallel=3', 'run-many -t lint --parallel=3']);
  const changed = nxRepo();
  assert.equal(changed.fc().code, 0);
  const file = path.join(changed.root, '.zero-friction/config.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  config.commands.fullCheck[0].run = 'node tools/nx.mjs run-many -t lint --parallel=4';
  write(changed.root, '.zero-friction/config.json', JSON.stringify(config, null, 2)); git(changed.root, 'commit', '-qam', 'config');
  assert.equal(changed.fc().code, 0);
  assert.deepEqual(changed.calls(), ['run-many -t lint --parallel=3', 'run-many -t lint --parallel=4'], 'a new command never passed: it runs in full');
});

test('a failed build skips the test and e2e items after it, lint still runs; --keep-going runs them all', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const item = (name, code = 0) => ({ name, run: `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, '${name}\\n'); process.exit(${code})"` });
  const root = repo({ commands: { affectedChecks: [], fullCheck: [item('build', 1), item('lint'), item('test'), item('e2e'), item('typecheck')] } });
  const r = run('checks/full-check.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.code, 1);
  assert.deepEqual(fs.readFileSync(log, 'utf8').split('\n').filter(Boolean), ['build', 'lint', 'typecheck']);
  assert.deepEqual(r.json.results.filter((x) => x.skipped).map((x) => [x.name, x.skipped]), [['test', 'build'], ['e2e', 'build']]);
  assert.match(run('checks/full-check.mjs', { cwd: root }).stdout, /skipped e2e \(not run: build failed and it needs what that builds; --keep-going runs it\)/);
  fs.rmSync(log);
  assert.equal(run('checks/full-check.mjs', { args: ['--keep-going'], cwd: root }).code, 1);
  assert.deepEqual(fs.readFileSync(log, 'utf8').split('\n').filter(Boolean), ['build', 'lint', 'test', 'e2e', 'typecheck']);
  assert.equal(skippedBy({ name: 'lint', run: 'pnpm lint' }, [{ name: 'build', run: 'pnpm build' }]), null);
  assert.equal(skippedBy({ name: 'test', run: 'pnpm test' }, [{ name: 'lint', run: 'pnpm lint' }]), null, 'only a build failure skips');
});

test('a pass whose tree changed during the run (an amend while it ran) records nothing and says so', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'amend', run: 'node tools/amend.mjs' }] } });
  write(root, 'tools/amend.mjs', `import { execSync } from 'node:child_process'; import fs from 'node:fs';
fs.writeFileSync('libs/x.ts', 'export const x = 2;\\n'); execSync('git add -A && git commit -q --amend --no-edit');\n`);
  write(root, 'libs/x.ts', 'export const x = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  const startTree = git(root, 'rev-parse', 'HEAD^{tree}').trim();
  const r = run('checks/full-check.mjs', { args: ['--json'], cwd: root }).json;
  assert.equal(r.passed, true); assert.equal(r.moved, true); assert.equal(r.stamped, false); assert.equal(r.tree, startTree);
  const text = run('checks/full-check.mjs', { args: ['status'], cwd: root });
  assert.notEqual(text.code, 0, 'the current tree has no pass');
});

test('a check that rewrites a tracked file (a formatter) records no pass, so the push does not take HEAD with the old file', async () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'fmt', run: 'node -e "require(\'fs\').writeFileSync(\'src.js\',\'fixed\\n\')"' }] } });
  write(root, 'src.js', 'broken\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'w');
  const r = run('checks/full-check.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.json.passed, true); assert.equal(r.json.stamped, false); assert.equal(r.json.moved, true);
  assert.match(r.json.note, /changed during the run/);
  write(root, 'src.js', 'broken\n');
  assert.match(run('checks/full-check.mjs', { cwd: root }).stdout, /formatter or fixer rewrote them/);
  const { fullCheckStatus } = await import('../../scripts/checks/full-check.mjs');
  const cfg = JSON.parse(fs.readFileSync(path.join(root, '.zero-friction/config.json'), 'utf8'));
  assert.equal(fullCheckStatus(root, cfg, { committed: true }).stamped, false, 'HEAD with broken src.js has no pass');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'fmt');
  const again = run('checks/full-check.mjs', { args: ['--json'], cwd: root });
  assert.equal(again.json.stamped, true, 'on the formatted tree the formatter changes nothing and the pass is recorded');
});

test('a change to a root file outside every project runs the whole run-many, not nx affected (Nx marks nothing for it)', () => {
  const { root, fc, calls } = nxRepo();
  assert.equal(fc().code, 0);
  write(root, 'tsconfig.base.json', '{"compilerOptions":{"strict":true}}\n');
  const r = fc();
  assert.equal(r.code, 0, r.stdout);
  assert.equal(calls()[1], 'run-many -t lint --parallel=3');
  assert.equal(r.json.results.find((x) => x.name === 'lint').affected, undefined);
  write(root, 'libs/ui/a.ts', 'export const a = 3;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'more');
  fc();
  assert.match(calls()[2], /^affected -t lint/, 'a change inside a project folder (project.json) still narrows');
});

test('runs that skip the Nx cache or name an e2e target are never narrowed to nx affected', () => {
  for (const r of ['nx run-many -t lint --skip-nx-cache', 'pnpm nx run-many -t test --skipNxCache', 'nx run-many -t e2e', 'nx run-many -t lint,e2e-ci', 'nx run-many --targets=e2e:ci']) assert.equal(affectedRun(r, 'b'), null, r);
});

test('a pass on this tree does not hold for an item whose command changed since: only that item runs again', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const item = (name, tag = name) => ({ name, run: `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, '${tag}\\n')"` });
  const cfgFile = (root) => path.join(root, '.zero-friction/config.json');
  const root = repo({ commands: { affectedChecks: [], fullCheck: [item('lint'), item('test')] } });
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.equal(run('checks/full-check.mjs', { args: ['status'], cwd: root }).code, 0);
  const cfg = JSON.parse(fs.readFileSync(cfgFile(root), 'utf8'));
  cfg.commands.fullCheck = [item('lint', 'lint2'), item('test')];
  fs.writeFileSync(cfgFile(root), JSON.stringify(cfg));
  const st = run('checks/full-check.mjs', { args: ['status', '--json'], cwd: root });
  assert.equal(st.code, 1, st.stdout);
  assert.deepEqual(st.json.plan.run, ['lint']);
  fs.rmSync(log);
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.deepEqual(fs.readFileSync(log, 'utf8').split('\n').filter(Boolean), ['lint2'], 'only the changed item ran');
  assert.equal(run('checks/full-check.mjs', { args: ['status'], cwd: root }).code, 0);
});
