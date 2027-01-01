// Findings from real sessions on a monorepo with three open deliveries in one worktree (0.45.0): one message per stop,
// readiness scoped to each delivery, review compared by content, the manual test the person did, Java visibility and
// coverage recorded in the plan, sed on a scratch file, lint after a reasoned shell edit, reuse in this session's
// lines, rtk in auto mode and a newer plugin version installed mid-session.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, DATA } from './helpers.mjs';
import { collector } from '../../hooks/exit-gate/collect.mjs';
import { GO_ON } from '../../hooks/exit-gate/closing.mjs';
import { passMark, samePass } from '../../hooks/exit-gate/scope.mjs';
import { compareVersions, installedVersion, versionLine } from '../../hooks/exit-gate/notes/plugin-version.mjs';
import { deliveryGlobs, deliveryFiles, globsName, markReviewed, reviewedAt, workTree, changedBetween, manualTestDone } from '../../scripts/delivery/ready.mjs';
import { javaVisibility } from '../../scripts/delivery/records/java-visibility.mjs';
import { inPlaceTargets, editShell } from '../../hooks/write-guard/edit-shell.mjs';
import { answer } from '../../hooks/rtk-rewrite.mjs';
import { scan } from '../../scripts/reuse/reuse-scan.mjs';

const commitAll = (root, m = 'c') => { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', m); };

test('collector: one message for the notes of a stop, the shared closing once at the end', () => {
  const c = collector();
  assert.equal(c.text('x'), '', 'no notes, nothing, even with an extra line');
  c.add(`Records missing. ${GO_ON}`);
  assert.equal(c.text(), `Records missing.\n\n${GO_ON}`);
  c.add('Delivery d1 is not ready yet.');
  c.add('');
  const t = c.text('zero-friction 0.44.0 loaded, 0.45.0 installed');
  assert.match(t, /has 2 notes for this stop[\s\S]*1\. Records missing\.\n\n2\. Delivery d1/);
  assert.equal(t.split(GO_ON).length, 2, 'the closing once');
  assert.match(t, /Also say in the report: zero-friction 0\.44\.0 loaded/);
});

test('collector: a note that declares its own closing (the implementer\'s commit note) ends the message with it, not the shared one', () => {
  const c = collector();
  c.add(`Records missing. ${GO_ON}`);
  c.add('Your block\'s work is not committed.', { closing: 'This note shows once; then return your report.' });
  const t = c.text();
  assert.ok(t.endsWith('This note shows once; then return your report.'), t);
  assert.ok(!t.includes(GO_ON));
  const alone = collector();
  alone.add('Not committed.', { closing: 'Then return your report.' });
  assert.equal(alone.text(), 'Not committed.\n\nThen return your report.');
});

test('exit gate: records, new units and the delivery note come in one block, in that order', async () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'feat');
  write(root, '.zero-friction/deliveries/d1/plan.md', '# d1 T\n\n- [ ] a (check: x)\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\n');
  const helper = write(root, 'src/helper/helper.js', 'export function helper() { return 1; }\n');
  const session = `one-${process.pid}-${Date.now()}`;
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  (await import('../../scripts/lib/session-work.mjs')).recordWrite(session, null, [helper]);
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop' } });
  assert.equal(r.json?.decision, 'block');
  const reason = r.json.reason;
  assert.match(reason, /notes for this stop/);
  assert.ok(reason.indexOf('New files') < reason.indexOf('Delivery d1'), reason);
  assert.equal((reason.match(/"decision"/g) || []).length, 0);
});

test('known failures: the pass is kept with the records, and stops counting when they change or end', () => {
  const root = repo({});
  const mark = passMark(root, 'sig', [{ id: 'k1', expires: '2999-01-01' }]);
  assert.equal(passMark(root, 'sig', []), 'sig', 'no accepted failure: the signature alone');
  assert.ok(samePass(root, mark, 'sig'));
  assert.ok(!samePass(root, mark, 'other'));
  assert.ok(!samePass(root, { ...mark, until: '2000-01-01' }, 'sig'), 'a record that ended');
  assert.ok(!samePass(root, { ...mark, known: 'x' }, 'sig'), 'the records changed');
  assert.ok(samePass(root, 'sig', 'sig'), 'a pass kept before 0.45.0');
});

test('plugin version: the newest install for this project, named once per session', () => {
  assert.equal(compareVersions('0.45.0', '0.44.9'), 1);
  assert.equal(compareVersions('0.44.0', '0.44.0'), 0);
  const root = tmp();
  const installed = { plugins: { 'zero-friction@zf': [
    { scope: 'user', version: '0.44.0' },
    { scope: 'project', projectPath: root, version: '0.46.0' },
    { scope: 'project', projectPath: '/elsewhere', version: '0.99.0' },
  ], 'other@zf': [{ scope: 'user', version: '9.0.0' }] } };
  assert.equal(installedVersion(installed, [root]), '0.46.0');
  // The project's own install wins over a newer user install; with none, the user install counts.
  const both = { plugins: { 'zero-friction@zf': [{ scope: 'user', version: '0.47.0' }, { scope: 'local', projectPath: root, version: '0.45.0' }] } };
  assert.equal(installedVersion(both, [root]), '0.45.0');
  assert.equal(installedVersion(both, ['/elsewhere']), '0.47.0');
  // Codex and Gemini do not read Claude Code's installed_plugins.json.
  for (const client of ['codex', 'gemini']) assert.equal(versionLine({ input: { session_id: `pv-${client}`, client }, root }, { installed, loaded: '0.44.0' }), '', client);
  const ctx = { input: { session_id: `pv-${Date.now()}` }, root };
  assert.match(versionLine(ctx, { installed, loaded: '0.44.0' }), /zero-friction 0\.44\.0 loaded, 0\.46\.0 installed: restart the session/);
  assert.equal(versionLine(ctx, { installed, loaded: '0.44.0' }), '', 'once per session');
  assert.equal(versionLine({ ...ctx, input: { session_id: 'pv-new' } }, { installed, loaded: '0.46.0' }), '', 'already the newest');
});

test('ready: each delivery answers for its own Files, and the session\'s changes no other delivery names', () => {
  const root = repo({ commands: { affectedChecks: [] } });
  git(root, 'checkout', '-q', '-b', 'three');
  const d = '.zero-friction/deliveries';
  write(root, `${d}/a/plan.md`, '# a\n\n### one\nFiles: libs/a/**, `libs/shared/{x,y}.ts`\n');
  write(root, `${d}/b/plan.md`, '# b\n\n### two\nFiles: libs/b\n');
  write(root, `${d}/b/two.md`, '# Block: two\n\nStatus: done\nFiles: tools/b.mjs\n');
  write(root, `${d}/c/plan.md`, '# c\n');
  assert.deepEqual(deliveryGlobs(path.join(root, d, 'a')), ['libs/a/**', 'libs/shared/{x,y}.ts']);
  assert.deepEqual(deliveryGlobs(path.join(root, d, 'b')), ['libs/b', 'tools/b.mjs']);
  assert.ok(globsName(['libs/b'], 'libs/b/x.ts') && !globsName(['libs/b'], 'libs/bb/x.ts'));
  const branch = ['libs/a/x.ts', 'libs/b/y.ts', 'tools/b.mjs', 'libs/shared/x.ts', 'apps/z.ts'];
  // apps/z.ts no delivery names: every one answers for it, with or without --since (push.mjs asks without it).
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'a'), { branch }).sort(), ['apps/z.ts', 'libs/a/x.ts', 'libs/shared/x.ts']);
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'b'), { branch }).sort(), ['apps/z.ts', 'libs/b/y.ts', 'tools/b.mjs']);
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'c'), { branch }), ['apps/z.ts'], 'no Files line: what no other delivery names');
  // The session's own change since its start goes to a delivery that names it, or to each one when none does.
  commitAll(root, 'plans');
  const start = git(root, 'rev-parse', 'HEAD');
  write(root, 'apps/new.ts', 'export const n = 1;\n');
  write(root, 'libs/b/z.ts', 'export const z = 1;\n');
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'a'), { branch: [], since: start }), ['apps/new.ts']);
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'b'), { branch: [], since: start }).sort(), ['apps/new.ts', 'libs/b/z.ts']);
});

test('ready: a Files glob that matches nothing claims nothing, "Files" needs its colon, and unclaimed files owe review', async () => {
  const root = repo({ commands: { affectedChecks: [] } });
  git(root, 'checkout', '-q', '-b', 'DEV-9');
  const d = '.zero-friction/deliveries';
  write(root, `${d}/a/plan.md`, '# a\n\n### one\nFiles: docs/notes.md\nFiles that matter are listed below\n');
  write(root, `${d}/b/plan.md`, '# b\n\n### two\nFiles: src/**, libs/typo/**\n');
  assert.deepEqual(deliveryGlobs(path.join(root, d, 'a')), ['docs/notes.md'], 'a sentence starting with Files is no list');
  write(root, 'docs/notes.md', 'x\n'); write(root, 'src/payments/charge.js', 'export const charge = () => 1;\n');
  write(root, 'libs/other/o.js', 'export const o = 1;\n');
  commitAll(root, 'w');
  const branch = ['docs/notes.md', 'src/payments/charge.js', 'libs/other/o.js'];
  // b's libs/typo/** matches nothing: it hides nothing from a; src/** stays b's.
  assert.deepEqual(deliveryFiles(root, path.join(root, d, 'a'), { branch }).sort(), ['docs/notes.md', 'libs/other/o.js']);
  const { readiness, markReviewed: mark } = await import('../../scripts/delivery/ready.mjs');
  const { loadConfig } = await import('../../scripts/lib/config.mjs');
  const { config } = loadConfig(root);
  mark(path.join(root, d, 'a', 'plan.md'), { tree: workTree(root) });
  commitAll(root, 'rev');
  // None of a's own files changed after the review, but an unclaimed one did: it still owes review.
  write(root, 'libs/other/o.js', 'export const o = 2;\n');
  commitAll(root, 'after');
  const r = readiness(root, config, 'a', { dir: path.join(root, d, 'a') });
  assert.ok(r.items.some((i) => i.kind === 'review' && /libs\/other\/o\.js/.test(i.what)), JSON.stringify(r.items));
});

test('exit gate: an item already named for one delivery of the branch is not named again for another', async () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: ['node -e "process.exit(0)"'] }, files: { unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'two');
  const d = '.zero-friction/deliveries';
  const plan = (id) => `# ${id}\n\n### main\nFiles: src/**\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\n`;
  write(root, `${d}/a/plan.md`, plan('a'));
  write(root, `${d}/b/plan.md`, plan('b'));
  const helper = write(root, 'src/helper/helper.js', 'export function helper() { return 1; }\n');
  const session = `dd-${process.pid}-${Date.now()}`;
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  (await import('../../scripts/lib/session-work.mjs')).recordWrite(session, null, [helper]);
  const r = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop' } });
  const reason = r.json?.reason || '';
  assert.match(reason, /Delivery a is not ready/);
  const ready = reason.slice(reason.indexOf('Delivery a is not ready'));
  assert.match(ready, /Delivery b is not ready/, 'b still owes its own review');
  assert.equal((ready.match(/files: no test: src\/helper\/helper\.js/g) || []).length, 1, 'named for a only');
  assert.equal((ready.match(/full check:/g) || []).length, 1, 'named for a only');
  assert.equal((ready.match(/no final review recorded/g) || []).length, 2, 'each delivery has its own review');
});

test('exit gate: a shared item comes back for another delivery once the tree changes or its first delivery is closed', async () => {
  const { recordWrite } = await import('../../scripts/lib/session-work.mjs');
  process.env.CLAUDE_PLUGIN_DATA = DATA;
  const root = repo({ commands: { affectedChecks: [], fullCheck: ['node -e "process.exit(0)"'] }, files: { unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'two');
  const d = '.zero-friction/deliveries';
  const plan = (id, files) => `# ${id}\n\n### main\nFiles: ${files}\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\n`;
  write(root, `${d}/a/plan.md`, plan('a', 'src/**'));
  write(root, `${d}/b/plan.md`, plan('b', 'src/**'));
  const helper = write(root, 'src/helper/helper.js', 'export function helper() { return 1; }\n');
  const session = `dd2-${process.pid}-${Date.now()}`;
  recordWrite(session, null, [helper]);
  const input = { cwd: root, session_id: session, hook_event_name: 'Stop' };
  const part = (reason, id) => { const at = reason.indexOf(`Delivery ${id} is not ready`); if (at < 0) return ''; const next = reason.indexOf('Delivery ', at + 9); return reason.slice(at, next < 0 ? undefined : next); };
  const first = run('hooks/exit-gate.mjs', { input }).json?.reason || '';
  assert.match(part(first, 'a'), /no test: src\/helper\/helper\.js/);
  assert.doesNotMatch(part(first, 'b'), /no test: src\/helper/);
  // a now answers for other files: on the new tree, b names the helper's missing test.
  write(root, `${d}/a/plan.md`, plan('a', 'docs/**'));
  const second = run('hooks/exit-gate.mjs', { input }).json?.reason || '';
  assert.match(part(second, 'b'), /no test: src\/helper\/helper\.js/, second);
  // b's claim is dropped once b is no longer open: a, back on src/**, names it again.
  fs.rmSync(path.join(root, d, 'b'), { recursive: true });
  write(root, `${d}/a/plan.md`, plan('a', 'src/**'));
  const third = run('hooks/exit-gate.mjs', { input }).json?.reason || '';
  assert.match(part(third, 'a'), /no test: src\/helper\/helper\.js/, third);
});

test('review: compared by content with the tree it recorded; a touch, an amend or a reformat in whitespace is not a change', () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitTests: false, unitFolders: false } });
  git(root, 'checkout', '-q', '-b', 'rev');
  const planFile = write(root, '.zero-friction/deliveries/r/plan.md', '# r\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\n');
  write(root, 'src/a.js', 'export const a = 1;\n');
  write(root, 'src/b.js', 'export const b = 1;\n');
  const tree = workTree(root);
  assert.match(tree, /^[0-9a-f]{40}$/);
  assert.equal(git(root, 'status', '--porcelain').includes('A '), false, 'the real index is untouched');
  markReviewed(planFile, { tree, now: new Date(Date.now() - 60000) });
  assert.equal(reviewedAt(fs.readFileSync(planFile, 'utf8')).tree, tree);
  const later = () => run('delivery/ready.mjs', { cwd: root, args: ['r', '--json'] }).json.items.find((i) => i.kind === 'review');
  const future = Date.now() / 1000 + 120;
  fs.utimesSync(path.join(root, 'src/a.js'), future, future);
  write(root, 'src/b.js', 'export const b = 1;  \n');
  assert.equal(later(), undefined, 'a new time, or only whitespace: no change after the review');
  write(root, 'src/a.js', 'export const a = 2;\n');
  assert.match(later().what, /1 file\(s\) changed after the review[\s\S]*src\/a\.js/);
  assert.equal(changedBetween(root, '0'.repeat(40), tree), null, 'a tree that is gone: file times again');
});

test('ready: a whitespace-only change counts after the review where whitespace is code (Python, YAML), not in JS or JSON', () => {
  const root = repo({});
  write(root, 'tool/run.py', 'if ready:\n    ship()\n'); write(root, 'ci.yml', 'jobs:\n  build:\n    steps: []\n');
  write(root, 'src/a.js', 'export const a = 1;\n'); write(root, 'conf.json', '{"a":1}\n');
  const before = workTree(root);
  write(root, 'tool/run.py', 'if ready:\nship()\n'); // only the indentation: ship() now always runs
  write(root, 'ci.yml', 'jobs:\n  build:\n  steps: []\n');
  write(root, 'src/a.js', 'export  const a = 1;\n'); write(root, 'conf.json', '{ "a": 1 }\n');
  const changed = changedBetween(root, before, workTree(root));
  assert.deepEqual([...changed].sort(), ['ci.yml', 'tool/run.py']);
});

test('ready: "Manual test: done by <person>" stands for the manual test list', () => {
  assert.ok(manualTestDone('## State\n\nManual test: done by Vitor (2026-12-28)\n'));
  assert.ok(manualTestDone('- Manual test: feito por Vitor (2026-12-28)\n'));
  assert.ok(!manualTestDone('Manual test: pending\n'));
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' }, evidence: { visualChangeGlobs: ['**/*.scss'] } });
  git(root, 'checkout', '-q', '-b', 'v');
  write(root, '.zero-friction/deliveries/m/plan.md', '# m\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\nManual test: done by Vitor (2026-12-28)\n\n## Manual test\n\n');
  write(root, 'src/a.scss', '.a { gap: 16px; }\n');
  const r = run('delivery/ready.mjs', { cwd: root, args: ['m', '--json'] });
  assert.ok(!r.json.items.some((i) => i.kind === 'manual test'), JSON.stringify(r.json.items));
});

test('Java visibility: a delivery plan\'s Decided line naming the types counts as decided', () => {
  const root = repo({});
  git(root, 'checkout', '-q', '-b', 'j');
  const start = git(root, 'rev-parse', 'HEAD');
  write(root, 'libs/ai/src/relay/RelayKeys.java', 'package ai.relay;\n\npublic class RelayKeys {\n  public String lookup(String k) { return k; }\n}\n');
  const items = [];
  const ctx = { root, start, config: {}, push: (x) => items.push(x) };
  javaVisibility(ctx, 'ai', { files: ['libs/ai/src/relay/RelayKeys.java'] });
  assert.equal(items[0].status, 'missing');
  write(root, '.zero-friction/deliveries/j/plan.md', '# j\n\n## State\n\nDecided: public API RelayKeys and lookup → OK (Vitor, 2026-12-25)\n');
  items.length = 0;
  javaVisibility(ctx, 'ai', { files: ['libs/ai/src/relay/RelayKeys.java'] });
  assert.equal(items[0].status, 'check', JSON.stringify(items));
  assert.match(items[0].why, /\.zero-friction\/deliveries\/j\/plan\.md/);
  write(root, '.zero-friction/deliveries/j/plan.md', '# j\n\nRelayKeys and lookup are still open\n');
  items.length = 0;
  javaVisibility(ctx, 'ai', { files: ['libs/ai/src/relay/RelayKeys.java'] });
  assert.equal(items[0].status, 'missing', 'a plan line that is not a Decided line does not count');
});

test('new units: .storybook and package entries are not units; Tested by, No own test and an importing spec cover a file', () => {
  const root = repo({ files: { unitFolders: true } });
  write(root, 'libs/glue/cli/keep.ts', 'export const k = 1;\n');
  write(root, 'libs/glue/package.json', JSON.stringify({ name: 'g', bin: { 'acme-design-mcp': './cli/acme-design-mcp.js' }, exports: { '.': './index.js' } }));
  write(root, 'libs/ui/select/select.ts', 'export const s = 1;\n');
  commitAll(root, 'base');
  git(root, 'checkout', '-q', '-b', 'u');
  write(root, '.storybook/manager.ts', 'export const m = 1;\n');
  write(root, 'libs/glue/cli/acme-design-mcp.js', 'export function main() {}\n');
  write(root, 'libs/ui/select/format.ts', 'export function fmt() {}\n');
  write(root, 'libs/ui/select/parse.ts', 'export function parse() {}\n');
  write(root, 'libs/ui/select/pick.ts', 'export function pick() {}\n');
  write(root, 'libs/ui/select/plain.ts', 'export function plain() {}\n');
  write(root, 'libs/ui/select/select.spec.ts', "import { pick } from './pick';\ndescribe('format', () => {});\n");
  write(root, '.zero-friction/deliveries/u/plan.md', '# u\n\n## State\n\nTested by: libs/ui/select/format.ts (select.spec.ts covers it, 92% lines)\nNo own test: libs/ui/select/parse* (only re-exports a parser)\n');
  const r = run('checks/new-units.mjs', { cwd: root, args: ['--json', '--base', 'main'] });
  const k = new Set(r.json.items.map((i) => `${i.kind}|${i.file}`));
  assert.ok(![...k].some((x) => x.includes('.storybook') || x.includes('acme-design-mcp')), [...k].join('\n'));
  assert.ok(!k.has('no test|libs/ui/select/format.ts') && !k.has('no test|libs/ui/select/parse.ts'), 'recorded in the plan');
  assert.ok(!k.has('no test|libs/ui/select/pick.ts'), 'a spec imports it');
  assert.ok(k.has('no test|libs/ui/select/plain.ts'));
  assert.match(r.json.items.find((i) => i.file === 'libs/ui/select/plain.ts' && i.kind === 'no test').why, /Tested by: libs\/ui\/select\/plain\.ts/);
  assert.ok(k.has('loose|libs/ui/select/plain.ts'), 'still loose');
});

test('write guard: sed -i on a scratch file outside every checkout goes through; on the project it is still turned away', () => {
  assert.deepEqual(inPlaceTargets("sed -i 's/a|b/c/;s/x/y/' /tmp/x.txt", '/repo'), { files: ['/tmp/x.txt'], unknown: false });
  assert.deepEqual(inPlaceTargets("perl -pi -e 's/a/b/' f1 f2", '/repo').files, ['/repo/f1', '/repo/f2']);
  assert.deepEqual(inPlaceTargets("sed -ne 's/a/b/p' -i /tmp/z", '/r').files, ['/tmp/z']);
  assert.equal(inPlaceTargets('sed -i "s/a/b/" $F', '/r').unknown, true);
  assert.equal(inPlaceTargets('cd src && sed -i s/a/b/ f', '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -n '1p' a", '/r'), null);
  assert.equal(editShell("sed -i s/a/b/ /tmp/a; node -e \"require('fs').writeFileSync('a','x')\"", { inPlace: false }), 'node writing files');
  const root = repo({ commands: { lintFile: { '**/*': 'true {file}' } } });
  const scratch = path.join(tmp('zf-scratch-'), 'notes.txt');
  fs.writeFileSync(scratch, 'a\n');
  const call = (command) => run('hooks/write-guard.mjs', { input: { cwd: root, session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } } }).json?.hookSpecificOutput?.permissionDecision;
  assert.equal(call(`sed -i 's/a/b/' ${scratch}`), undefined);
  assert.equal(call(`sed -i 's/a/b/' ${scratch} src/a.js`), 'deny', 'one target in the project');
  assert.equal(call("sed -i 's/a/b/' src/a.js"), 'deny');
});

test('write guard: a sed program that writes (w, e), --follow-symlinks or a link into the repo is not a scratch edit; redirections are no target', () => {
  assert.deepEqual(inPlaceTargets("sed -i 's/a/b/' /tmp/x.txt 2>/dev/null", '/r'), { files: ['/tmp/x.txt'], unknown: false });
  assert.deepEqual(inPlaceTargets("sed -i 's/a/b/' /tmp/x.txt > /tmp/log", '/r').files, ['/tmp/x.txt']);
  assert.equal(inPlaceTargets("sed -i 's/a/b/w /repo/README.md' /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -i -e 's/a/b/' -e 'w /repo/out' /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -i 's/a/date/e' /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -i --follow-symlinks 's/a/b/' /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -i -f prog.sed /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("perl -pi -e 'open(F, \">/repo/a\")' /tmp/x", '/r').unknown, true);
  assert.equal(inPlaceTargets("sed -i 's/a/b/' /tmp/x\\ y", '/r').unknown, true, 'an escaped space');
  assert.equal(inPlaceTargets("sed -i 's/hello world/x/g' /tmp/x", '/r').unknown, false);
  const root = repo({ commands: { lintFile: { '**/*': 'true {file}' } } });
  const link = path.join(tmp('zf-link-'), 'readme');
  fs.symlinkSync(path.join(root, 'README.md'), link);
  assert.deepEqual(inPlaceTargets(`sed -i 's/a/b/' ${link}`, '/r').files, [path.join(root, 'README.md')], 'the link is followed');
  const call = (command) => run('hooks/write-guard.mjs', { input: { cwd: root, session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } } }).json?.hookSpecificOutput?.permissionDecision;
  assert.equal(call(`sed -i 's/a/b/' ${link}`), 'deny');
  const scratch = path.join(tmp('zf-scratch-'), 'notes.txt');
  fs.writeFileSync(scratch, 'a\n');
  assert.equal(call(`sed -i 's/a/b/w ${path.join(root, 'README.md')}' ${scratch}`), 'deny');
  assert.equal(call(`sed -i 's/a/b/' ${scratch} 2>/dev/null`), undefined);
});

test('lint-file: after a command let through with ZF_EDIT_REASON, the files it changed are formatted and linted', () => {
  const root = repo({ commands: { lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, formatFile: {} } });
  write(root, 'tools/lint.cjs', "const s=require('fs').readFileSync(process.argv[2],'utf8'); if(s.includes('BAD')){console.error('found BAD in '+process.argv[2]);process.exit(1)}");
  write(root, 'src/a.js', 'ok\n');
  write(root, 'src/b.js', 'ok\n');
  commitAll(root, 'tools');
  const command = `ZF_EDIT_REASON="400 generated files" node gen.mjs`;
  const input = { cwd: root, session_id: `re-${Date.now()}`, tool_use_id: 'tu1', tool_name: 'Bash', tool_input: { command } };
  assert.equal(run('hooks/write-guard.mjs', { input: { ...input, hook_event_name: 'PreToolUse' } }).json, null);
  write(root, 'src/a.js', 'BAD\n');
  const after = run('hooks/lint-file.mjs', { input: { ...input, hook_event_name: 'PostToolUse' } });
  assert.equal(after.code, 2, after.stdout + after.stderr);
  assert.match(after.stderr, /found BAD in src\/a\.js/);
  assert.doesNotMatch(after.stderr, /src\/b\.js/);
  assert.equal(run('hooks/lint-file.mjs', { input: { ...input, tool_use_id: 'tu2', tool_input: { command: 'ls' } } }).code, 0, 'any other shell command: nothing');
});

test('lint-file: a reasoned shell edit lints only the files whose content it changed, not another agent\'s earlier edits', () => {
  const root = repo({ commands: { lintFile: { '**/*.js': 'node tools/lint.cjs {file}' }, formatFile: {} } });
  write(root, 'tools/lint.cjs', "const s=require('fs').readFileSync(process.argv[2],'utf8'); if(s.includes('BAD')){console.error('found BAD in '+process.argv[2]);process.exit(1)}");
  write(root, 'src/a.js', 'ok\n'); write(root, 'src/other.js', 'ok\n');
  commitAll(root, 'tools');
  write(root, 'src/other.js', 'BAD from another agent\n');
  const command = `ZF_EDIT_REASON="400 generated files" node gen.mjs`;
  const input = { cwd: root, session_id: `re2-${Date.now()}`, tool_use_id: 'tu3', tool_name: 'Bash', tool_input: { command } };
  run('hooks/write-guard.mjs', { input: { ...input, hook_event_name: 'PreToolUse' } });
  // The other agent's file is touched again (a newer time, same content); the command writes a.js.
  const future = Date.now() / 1000 + 5;
  fs.utimesSync(path.join(root, 'src/other.js'), future, future);
  write(root, 'src/a.js', 'BAD\n');
  const after = run('hooks/lint-file.mjs', { input: { ...input, hook_event_name: 'PostToolUse' } });
  assert.match(after.stderr, /found BAD in src\/a\.js/);
  assert.doesNotMatch(after.stderr, /src\/other\.js/);
});

test('reuse: with the session start, only copies in lines changed since then', () => {
  const block = 'function total(items) {\n  let sum = 0;\n  for (const i of items) sum += i.price * i.qty;\n  const tax = sum * 0.1;\n  const ship = sum > 100 ? 0 : 10;\n  return sum + tax + ship;\n}\n';
  const root = repo({ reuse: { include: ['**/*.js'], minLines: 4 } });
  write(root, 'src/a.js', block);
  commitAll(root, 'a');
  git(root, 'checkout', '-q', '-b', 'r');
  write(root, 'src/b.js', block);
  commitAll(root, 'b, before the session');
  const start = git(root, 'rev-parse', 'HEAD');
  write(root, 'src/c.js', 'export const other = 1;\n');
  const cfg = { reuse: { include: ['**/*.js'], minLines: 4 } };
  assert.ok(scan(root, cfg, { base: 'main' }).hits.length > 0, 'the branch has the copy');
  assert.equal(scan(root, cfg, { since: start }).hits.length, 0, 'not in this session\'s lines');
  write(root, 'src/c.js', block);
  assert.ok(scan(root, cfg, { since: start }).hits.some((h) => h.file === 'src/c.js'));
});

test('rtk: in auto mode the command is not rewritten, only named', () => {
  assert.deepEqual(Object.keys(answer({ command: 'rtk git status' }, 'claude', 'auto').hookSpecificOutput), ['hookEventName', 'additionalContext']);
  assert.match(answer({ command: 'rtk git status' }, 'claude', 'auto').hookSpecificOutput.additionalContext, /rtk git status/);
  assert.deepEqual(answer({ command: 'rtk ls' }, 'claude', 'default').hookSpecificOutput.updatedInput, { command: 'rtk ls' });
});

test('ready: uncommitted changes with no full check on their tree leave the delivery not ready (missing, not check)', () => {
  const root = repo({ commands: { affectedChecks: [], fullCheck: [{ name: 'ok', run: 'node -e "0"' }] }, files: { unitFolders: false, unitTests: false } });
  git(root, 'checkout', '-q', '-b', 'dirty');
  const planFile = write(root, '.zero-friction/deliveries/w/plan.md', '# w\n\n## State\n\nSummary: s\nPending decisions: none\nNext step: n\n');
  write(root, 'docs/guide.md', 'x\n');
  markReviewed(planFile, { tree: workTree(root) });
  const r = run('delivery/ready.mjs', { cwd: root, args: ['w', '--json'] }).json;
  const fc = r.items.find((i) => i.kind === 'full check');
  assert.equal(fc.status, 'missing', JSON.stringify(r.items));
  assert.equal(r.ready, false);
  assert.equal(run('checks/full-check.mjs', { cwd: root }).code, 0);
  assert.equal(run('delivery/ready.mjs', { cwd: root, args: ['w', '--json'] }).json.items.find((i) => i.kind === 'full check'), undefined, 'the pass on the uncommitted tree counts');
});

test('Java visibility: a plain sentence naming the words decides nothing; code form on a line about visibility does', async () => {
  const { findDecided } = await import('../../scripts/docs/decided.mjs');
  const root = repo({});
  write(root, 'docs/specs/relay.md', '# Relay\n\nThe relay can send a message and get the key.\n\n`RelayKeys.lookup()` stays public API.\n');
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'spec');
  const hits = findDecided(root, ['send', 'get', 'Relay', 'lookup', 'RelayKeys'], { commits: 0, visibility: true });
  assert.deepEqual([...new Set(hits.map((h) => h.term))].sort(), ['RelayKeys', 'lookup']);
  assert.ok(findDecided(root, ['send'], { commits: 0 }).length, 'the plain search still finds the word');
  assert.equal(findDecided(root, ['RelayKeys'], { commits: 0, visibility: true, exclude: ['docs/specs/relay.md'] }).length, 0, 'a file the branch changed is skipped');
  // Portuguese: visibilidade / público.
  write(root, 'docs/adr/0001-relay.md', '# 0001\n\nO método `send` fica público.\n');
  assert.equal(findDecided(root, ['send'], { commits: 0, visibility: true })[0].file, 'docs/adr/0001-relay.md');
});

test('new units: a No own test glob wider than one folder, a Tested by naming no real test, stories and main entries cover nothing', () => {
  const root = repo({ files: { unitFolders: false } });
  write(root, 'libs/ui/package.json', JSON.stringify({ name: 'ui', main: './src/core/core.js', bin: './bin/ui.js' }));
  write(root, 'libs/ui/src/keep.ts', 'export const k = 1;\n');
  commitAll(root, 'base');
  git(root, 'checkout', '-q', '-b', 'w');
  write(root, 'libs/ui/src/a/a.ts', 'export function a() {}\n');
  write(root, 'libs/ui/src/b/b.ts', 'export function b() {}\n');
  write(root, 'libs/ui/src/c/c.ts', 'export function c() {}\n');
  write(root, 'libs/ui/src/c/c.stories.ts', "import { c } from './c';\nexport default { title: 'c' };\n");
  write(root, 'libs/ui/src/d/d.ts', 'export function d() {}\n');
  write(root, 'libs/ui/src/d/d.mock.ts', "import { d } from './d';\n");
  write(root, 'libs/ui/src/d/__mocks__/x.spec.ts', "import { d } from '../d';\n");
  write(root, 'libs/ui/src/core/core.js', 'export function core() {}\n');
  write(root, 'libs/ui/bin/ui.js', 'export function main() {}\n');
  write(root, 'libs/ui/src/e/e.ts', 'export function e() {}\n');
  write(root, 'libs/ui/src/e/other.spec.ts', "describe('other', () => {});\n");
  write(root, '.zero-friction/deliveries/w/plan.md', '# w\n\n## State\n\nNo own test: libs/ui/src/** (helpers)\nTested by: libs/ui/src/e/e.ts (other.spec.ts)\nTested by: libs/ui/src/b/b.ts (the integration suite)\n');
  const r = run('checks/new-units.mjs', { cwd: root, args: ['--json', '--base', 'main'] });
  const by = (f) => r.json.items.find((i) => i.kind === 'no test' && i.file === f);
  assert.match(by('libs/ui/src/a/a.ts')?.why || '', /names \d+ folders, wider than one unit/, JSON.stringify(r.json.items));
  assert.ok(by('libs/ui/src/c/c.ts'), 'a story importing it is no test');
  assert.ok(by('libs/ui/src/d/d.ts'), 'mocks are no test');
  assert.ok(by('libs/ui/src/core/core.js'), 'a main entry is code that needs a test');
  assert.equal(by('libs/ui/bin/ui.js'), undefined, 'a bin entry is not a unit');
  assert.match(by('libs/ui/src/e/e.ts')?.why || '', /names no existing test that imports or names e\.ts/);
  assert.ok(by('libs/ui/src/b/b.ts'), 'a Tested by naming no test file does not hold');
  // One unit folder is fine; a Tested by naming a test that names the file is fine.
  write(root, '.zero-friction/deliveries/w/plan.md', '# w\n\n## State\n\nNo own test: libs/ui/src/a/** (only re-exports)\nTested by: libs/ui/src/e/e.ts (other.spec.ts)\n');
  write(root, 'libs/ui/src/e/other.spec.ts', "describe('other and e', () => {});\n");
  const again = run('checks/new-units.mjs', { cwd: root, args: ['--json', '--base', 'main'] }).json.items.filter((i) => i.kind === 'no test').map((i) => i.file);
  assert.ok(!again.includes('libs/ui/src/a/a.ts') && !again.includes('libs/ui/src/e/e.ts'), again.join(', '));
});
