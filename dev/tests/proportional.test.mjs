// Checks and records follow what changed: agent tooling alone needs no new full check, no records, no evidence and no
// reviewer round, and a change in one app reruns only that app's full-check items and the workspace-wide ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { isUnchecked, uncheckedGlobs, carriesOver, readsWholeRepo } from '../../scripts/lib/unchecked.mjs';
import { carryPlan, startPassed } from '../../scripts/checks/full-check.mjs';

const tree = (root) => git(root, 'rev-parse', 'HEAD^{tree}');

// A command that appends its name to a log outside the repository, so the test can count what ran.
const logged = (log, name) => `node -e "require('fs').appendFileSync(${JSON.stringify(log).replace(/"/g, '\\"')}, '${name}\\n')"`;
const ran = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);

function pushable(config) {
  const root = repo(config);
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-9');
  return root;
}

test('unchecked paths: agent tooling and plugin state by default, paths.unchecked adds, "!" takes a default out', () => {
  for (const f of ['.claude/settings.json', '.codex/config.toml', '.gemini/settings.json', '.cursor/rules/a.mdc', '.zero-friction/deliveries/d1/plan.md', 'AGENTS.md', 'libs/ui/CLAUDE.md', '.zf-slot']) assert.ok(isUnchecked({}, f), f);
  for (const f of ['.agents/CHANGES.md', '.agents/RELEASE-SUMMARY.md', '.agents/skills/x/SKILL.md', 'package.json', 'pnpm-lock.yaml', 'nx.json', 'tsconfig.base.json', '.github/workflows/ci.yml', 'libs/ui/src/a.ts', 'docs/x.md', 'src/.claude-like.ts']) assert.ok(!isUnchecked({}, f), f);
  const config = { paths: { unchecked: ['tools/notes/**', '!.claude/skills/**'], evidence: 'docs/evidence' } };
  assert.ok(isUnchecked(config, 'tools/notes/a.txt'));
  assert.ok(isUnchecked(config, 'docs/evidence/DEV-1/a.png'));
  assert.ok(!isUnchecked(config, '.claude/skills/x/SKILL.md'), 'taken out by "!"');
  assert.ok(isUnchecked(config, '.claude/settings.json'), 'the rest of .claude stays');
  assert.ok(!uncheckedGlobs(config).some((g) => g.startsWith('!')));
  assert.ok(!carriesOver({}, '.zero-friction/config.json'), 'the file that lists the checks always counts');
  assert.ok(!carriesOver({ mirror: [{ from: '.agents/skills', to: '.claude/skills' }] }, '.claude/skills/a/SKILL.md'), 'a mirror end may be validated');
  assert.ok(!carriesOver({}, '.claude/skills/a/SKILL.md', ['node scripts/validate.mjs .claude/skills']), 'a check that names the folder reads it');
  assert.ok(carriesOver({}, '.claude/settings.json', ['pnpm nx run-many -t lint test build e2e']));
});

test('an amend that only changes .claude/settings.json keeps the earlier full-check pass, and push says so', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = pushable({ commands: { affectedChecks: [], fullCheck: [{ name: 'all', run: logged(log, 'all') }] } });
  write(root, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] } }, null, 2));
  write(root, 'src/a.js', 'export const a = 1;\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.deepEqual(ran(log), ['all']);
  const passed = tree(root);
  write(root, '.claude/settings.json', '{}\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '-m', 'work');
  assert.notEqual(tree(root), passed);
  const status = run('checks/full-check.mjs', { args: ['status'], cwd: root });
  assert.equal(status.code, 0, status.stdout); assert.match(status.stdout, /carries over to this tree: .*only \.claude\/settings\.json changed since, which no check reads/);
  const again = run('checks/full-check.mjs', { cwd: root });
  assert.equal(again.code, 0); assert.match(again.stdout, /Nothing ran/);
  assert.deepEqual(ran(log), ['all'], 'nothing ran again');
  const push = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(push.code, 0, JSON.stringify(push.json)); assert.deepEqual(push.json.fullCheckCarried.paths, ['.claude/settings.json']);
  assert.equal(run('checks/full-check.mjs', { args: ['--all'], cwd: root }).code, 0);
  assert.deepEqual(ran(log), ['all', 'all'], '--all runs it anyway');
  write(root, 'src/a.js', 'export const a = 2;\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '-m', 'work');
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).code, 1, 'code changed: a new pass');
});

test('a branch that changes only agent tooling since it started needs no pass of its own', () => {
  const root = pushable({ commands: { affectedChecks: [], fullCheck: [{ name: 'fail', run: 'node -e "process.exit(1)"' }] } });
  write(root, '.claude/settings.json', '{}\n'); write(root, 'AGENTS.md', '# agents\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'tooling');
  const push = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(push.code, 0, JSON.stringify(push.json)); assert.equal(push.json.fullCheckCarried.base, true);
  write(root, '.zero-friction/config.json', JSON.stringify({ commands: { affectedChecks: [], fullCheck: [{ name: 'fail', run: 'node -e "process.exit(2)"' }] } }));
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'config');
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).code, 1, 'the config lists the checks: it always counts');
});

test('full-check reruns only the items of the apps that changed, the e2e ones and the top-level ones', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const projects = [
    { name: 'web', path: 'apps/web', type: 'app', commands: { fullCheck: [{ name: 'web', run: logged(log, 'web') }] } },
    { name: 'admin', path: 'apps/admin', type: 'app', commands: { fullCheck: [{ name: 'admin', run: logged(log, 'admin') }] } },
    { name: 'web-e2e', path: 'apps/web-e2e', type: 'e2e', commands: { fullCheck: [{ name: 'e2e', run: logged(log, 'e2e') }] } },
    { name: 'ui', path: 'libs/ui', type: 'library', commands: { fullCheck: [{ name: 'ui', run: logged(log, 'ui') }] } },
  ];
  const root = pushable({ projects, commands: { affectedChecks: [], fullCheck: [{ name: 'format', run: logged(log, 'format') }] } });
  for (const p of projects) write(root, `${p.path}/a.txt`, '1\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.deepEqual(ran(log).sort(), ['admin', 'e2e', 'format', 'ui', 'web']);
  fs.rmSync(log);
  write(root, 'apps/web/a.txt', '2\n'); git(root, 'commit', '-qam', 'web');
  const st = run('checks/full-check.mjs', { args: ['status', '--json'], cwd: root }).json;
  assert.deepEqual(st.plan.carried.sort(), ['admin', 'ui']);
  const r = run('checks/full-check.mjs', { cwd: root });
  assert.equal(r.code, 0, r.stdout); assert.match(r.stdout, /carried admin/);
  assert.deepEqual(ran(log).sort(), ['e2e', 'format', 'web']);
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).code, 0);
  fs.rmSync(log);
  write(root, 'libs/ui/a.txt', '2\n'); git(root, 'commit', '-qam', 'ui');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.deepEqual(ran(log).sort(), ['admin', 'e2e', 'format', 'ui', 'web'], 'a library is read by others: everything');
  fs.rmSync(log);
  write(root, 'package.json', '{}\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'root');
  assert.deepEqual(carryPlan(root, { projects, commands: { fullCheck: [{ name: 'format', run: 'x' }] } }, git(root, 'rev-parse', 'HEAD~1^{tree}'), tree(root)).carried, [], 'a file outside the projects: everything');
});

test('a full-check item the earlier pass did not run (new, or its command changed) runs even when the rest carries', () => {
  const root = repo({ commands: { fullCheck: [{ name: 'a', run: 'node -e "0"' }] } });
  const from = tree(root);
  write(root, '.claude/settings.json', '{}\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'tooling');
  const config = { commands: { fullCheck: [{ name: 'a', run: 'node -e "0"' }, { name: 'b', run: 'node -e "1"' }] } };
  assert.deepEqual(carryPlan(root, config, from, tree(root), { names: ['a'], runs: { a: 'node -e "0"' } }).run, ['b']);
  assert.deepEqual(carryPlan(root, config, from, tree(root), { names: ['a', 'b'], runs: { a: 'node -e "2"', b: 'node -e "1"' } }).run, ['a']);
  assert.equal(carryPlan(root, config, 'f'.repeat(40), tree(root)), null, 'a tree git no longer has: no carry');
});

test('a change only to agent tooling owes no records, evidence, manual test or reviewer round', () => {
  const root = pushable({ ui: { storybookUrl: 'http://localhost:6006' }, commands: { affectedChecks: [] } });
  git(root, 'branch', '-m', 'DEV-5');
  write(root, '.codex/config.toml', 'model = "x"\n'); write(root, '.claude/skills/x/template.html', '<p>x</p>\n'); write(root, 'AGENTS.md', '# a\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'tooling');
  const rec = run('delivery/records.mjs', { args: ['--json'], cwd: root }).json;
  assert.deepEqual(rec.items.filter((i) => i.status === 'missing'), []);
  write(root, '.zero-friction/deliveries/DEV-5/plan.md', '# DEV-5 Tooling\n\nSpecs: none\nReason: r\n\n## State\n');
  const r = run('delivery/ready.mjs', { args: ['DEV-5', '--json'], cwd: root }).json;
  assert.equal(r.ready, true, JSON.stringify(r.items));
  assert.ok(r.items.some((i) => i.kind === 'review' && i.status === 'check' && /only agent tooling changed/.test(i.what)));
  assert.ok(!r.items.some((i) => ['evidence', 'manual test', 'record'].includes(i.kind)), JSON.stringify(r.items));
});

test('the exit gate does not run the affected checks again on files that passed at an earlier stop', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = repo({ commands: { affectedChecks: [`${logged(log, 'check')} {files}`] } });
  write(root, 'src/a.js', 'export const a = 1;\n');
  const input = { cwd: root, session_id: `prop-${Date.now()}`, hook_event_name: 'Stop' };
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check']);
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'a');
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check'], 'same content, committed: not again');
  write(root, 'src/a.js', 'export const a = 2;\n');
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check', 'check'], 'changed: again');
  write(root, '.gemini/settings.json', '{}\n');
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check', 'check'], 'agent tooling is not a checked file');
});

test('the exit gate runs the checks again when a file the changed code imports is deleted, and with changedLines on any changed file', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = repo({ commands: { affectedChecks: [`${logged(log, 'check')} {files}`] } });
  write(root, 'src/b.ts', 'export const b = 1;\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'b');
  const input = { cwd: root, session_id: `prop-del-${Date.now()}`, hook_event_name: 'Stop' };
  write(root, 'src/a.ts', "import { b } from './b';\nexport const a = b;\n");
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check']);
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check'], 'nothing changed: not again');
  fs.rmSync(path.join(root, 'src/b.ts'));
  run('hooks/exit-gate.mjs', { input });
  assert.deepEqual(ran(log), ['check', 'check'], 'b.ts deleted, a.ts unchanged: again');
  // changedLines reads its own list, Markdown and tooling included: a change there is a new read.
  const lines = path.join(tmp('zf-log-'), 'lines.log');
  const r2 = repo({ commands: { affectedChecks: [`${logged(log, 'c2')} {files}`], changedLines: [{ name: 'md', run: `${logged(lines, 'lines')} {files}` }] } });
  const in2 = { cwd: r2, session_id: `prop-cl-${Date.now()}`, hook_event_name: 'Stop' };
  write(r2, 'src/a.js', 'export const a = 1;\n');
  run('hooks/exit-gate.mjs', { input: in2 });
  assert.equal(ran(lines).length, 1);
  write(r2, 'docs/notes.md', '# notes\n');
  run('hooks/exit-gate.mjs', { input: in2 });
  assert.equal(ran(lines).length, 2, 'a changed Markdown file changes what changedLines reads');
});

test('formatters and whole-repository lint are never carried over a change to agent tooling: they run alone', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const items = [{ name: 'format', run: `${logged(log, 'format')} && echo prettier --check .` }, { name: 'build', run: logged(log, 'build') }];
  const root = pushable({ commands: { affectedChecks: [], fullCheck: items } });
  write(root, 'src/a.js', '1\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.deepEqual(ran(log).sort(), ['build', 'format']);
  write(root, '.claude/settings.json', '{\n  "a": 1,\n}\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'tooling');
  const st = run('checks/full-check.mjs', { args: ['status', '--json'], cwd: root }).json;
  assert.equal(st.stamped, false); assert.deepEqual(st.plan.run, ['format']); assert.deepEqual(st.plan.carried, ['build']);
  const r = run('checks/full-check.mjs', { cwd: root });
  assert.equal(r.code, 0, r.stdout); assert.match(r.stdout, /carried build/);
  assert.deepEqual(ran(log).sort(), ['build', 'format', 'format'], 'only the formatter ran again');
  for (const w of ['prettier --check .', 'pnpm nx format:check', 'npx oxfmt --check', 'biome check .', 'dprint check', 'markdownlint-cli2 "**/*.md"', 'eslint .', 'oxlint', 'pnpm lint', 'pnpm nx run-many -t lint', 'cargo fmt --check']) assert.ok(readsWholeRepo(w), w);
  for (const n of ['pnpm nx run-many -t lint test build e2e', 'pnpm nx run ui:lint', 'nx run-many -t lint -p ui', 'eslint src', 'eslint --format json src', 'npm test', 'pnpm nx run-many -t build']) assert.ok(!readsWholeRepo(n), n);
});

test('a branch carries no pass from a start commit that never passed and is not on origin', () => {
  const root = pushable({ commands: { affectedChecks: [], fullCheck: [{ name: 'fail', run: 'node -e "process.exit(1)"' }] } });
  write(root, 'src/a.js', 'broken\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'unpushed work');
  git(root, 'checkout', '-q', '-b', 'DEV-10');
  run('delivery/worktree-base.mjs', { args: ['record', 'DEV-9'], cwd: root });
  write(root, '.claude/settings.json', '{}\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'tooling');
  const st = run('checks/full-check.mjs', { args: ['status', '--json'], cwd: root }).json;
  assert.equal(st.stamped, false, JSON.stringify(st));
  assert.equal(startPassed(root, {}, git(root, 'rev-parse', 'DEV-9')), false);
  assert.equal(startPassed(root, {}, git(root, 'rev-parse', 'main')), true, 'on origin/main');
});

test('full-check does not stop at "already passed" while the tree has uncommitted changes a check reads', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = pushable({ commands: { affectedChecks: [], fullCheck: [{ name: 'all', run: logged(log, 'all') }] } });
  write(root, 'src/a.js', '1\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'work');
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  write(root, '.claude/settings.json', '{}\n');
  assert.match(run('checks/full-check.mjs', { cwd: root }).stdout, /Nothing ran: .*only \.claude\/settings\.json changed since/, 'agent tooling alone: still passed');
  write(root, 'src/a.js', '2\n');
  const r = run('checks/full-check.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.json.already, undefined); assert.equal(r.json.stamped, true); assert.equal(r.json.uncommitted, true);
  assert.match(r.json.note, /once every one is staged as it is \(git add src\/a\.js, \.claude\/\)/);
  assert.doesNotMatch(r.json.note, /\bcommit,|then run it again/, 'it never tells the agent to commit');
  assert.deepEqual(ran(log), ['all', 'all']);
});

test('a pass on staged changes is recorded for the index tree: the commit or amend made from it needs no new run, and push accepts it', () => {
  const log = path.join(tmp('zf-log-'), 'ran.log');
  const root = pushable({ commands: { affectedChecks: [], fullCheck: [{ name: 'all', run: logged(log, 'all') }] }, fullCheckBeforePush: true });
  write(root, 'src/a.js', '1\n'); git(root, 'add', '-A');
  const fc = run('checks/full-check.mjs', { cwd: root });
  assert.equal(fc.code, 0, fc.stdout);
  assert.match(fc.stdout, /recorded for the uncommitted changes \(tree [0-9a-f]{8}\): the pass counts for the commit made from the staged changes as they are/);
  assert.doesNotMatch(fc.stdout, /commit, then run it again/);
  const stamp = JSON.parse(fs.readFileSync(path.join(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'zero-friction', 'full-check.json'), 'utf8'))['DEV-9'];
  assert.equal(stamp.tree, git(root, 'write-tree')); assert.equal(stamp.uncommitted, true); assert.equal(typeof stamp.report.all.ms, 'number');
  const st = run('checks/full-check.mjs', { args: ['status'], cwd: root });
  assert.equal(st.code, 0); assert.match(st.stdout, /passed on the uncommitted changes/);
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).code, 1, 'push sends HEAD, which lacks the staged change');
  assert.match(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).json.problems.join(' '), /passed on the uncommitted changes/);
  git(root, 'commit', '-qm', 'work');
  assert.match(run('checks/full-check.mjs', { cwd: root }).stdout, /Already passed on this tree/);
  const push = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(push.code, 0, JSON.stringify(push.json));
  write(root, 'src/a.js', '2\n'); git(root, 'add', '-A'); assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  git(root, 'commit', '-q', '--amend', '-m', 'work');
  assert.equal(run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root }).code, 0, 'the amend has the pass');
  assert.deepEqual(ran(log), ['all', 'all'], 'one run per tree');
});
