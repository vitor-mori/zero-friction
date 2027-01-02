// A simple change ships fast (principles 3 and 4, dev/PRINCIPLES.md): one component's look owes one screenshot, no
// manual test list, video or servers; a one-key config tweak stays small; a small fix to the lines a review named
// skips the second review; and a branch with an extra commit under one-commit landing is squashed by a script instead
// of being refused with a hand-written message to make.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp, PLUGIN, DATA } from './helpers.mjs';

process.env.CLAUDE_PLUGIN_DATA = DATA;
const { confinedVisual, evidenceSettings } = await import('../../scripts/lib/evidence.mjs');
const { checkEvidence } = await import('../../scripts/evidence/check.mjs');
const { fixSize } = await import('../../scripts/checks/fix-size.mjs');
const { squashMessage, branchCommits } = await import('../../scripts/commits/commit.mjs');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');
const PLAN = '# d1 Tree\n\nSpecs: none\nReason: r\n\n## Blocks\n\n### main\nFiles: libs/ui/src/tree/**\n- [x] a (check: x)\n\n## State (updated at every stop)\n\nSummary: s\nPending decisions: none\nReviewed: 2099-01-01T00:00:00Z by reviewer\nNext step: n\n';

test('confinedVisual: styles or template of one folder only', () => {
  const s = evidenceSettings({});
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.scss'], s), true);
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.scss', 'libs/ui/src/tree/tree.component.html', 'libs/ui/src/tree/tree.spec.ts'], s), true, 'a test beside it is no visual file');
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.scss', 'libs/ui/src/list/list.scss'], s), false, 'two folders');
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.scss', 'libs/ui/src/tree/tree.component.ts'], s), false, 'the component class changed too');
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.stories.ts'], s), false);
  assert.equal(confinedVisual(['libs/ui/src/tree/tree.ts'], s), false, 'nothing visual');
});

test('checkEvidence single: one screenshot is enough; none is missing', () => {
  const dir = tmp('zf-ev-');
  const s = evidenceSettings({ evidence: { themes: ['light', 'dark'] } });
  const none = checkEvidence(dir, s, { visual: true, single: true });
  assert.deepEqual(none.items.map((i) => i.status), ['missing']);
  assert.match(none.items[0].fix, /no video, manual test list or servers/);
  write(dir, 'after--tree--1280--light.png', 'x');
  assert.deepEqual(checkEvidence(dir, s, { visual: true, single: true }).items, [], 'no before, note, other viewports, theme or video');
  assert.ok(checkEvidence(dir, s, { visual: true }).items.some((i) => i.status === 'missing'), 'the full set still applies otherwise');
});

test('ready.mjs: one component\'s look asks no manual test list or video, only one screenshot', () => {
  const root = repo({ commands: { affectedChecks: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' } });
  git(root, 'checkout', '-q', '-b', 'd1');
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN);
  write(root, 'libs/ui/src/tree/tree.scss', '.tree { max-width: 320px; }\n');
  const r = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  const kinds = r.json.items.map((i) => `${i.kind}: ${i.what}`);
  assert.ok(!kinds.some((k) => k.startsWith('manual test')), kinds.join('\n'));
  assert.deepEqual(r.json.items.filter((i) => i.kind === 'evidence').map((i) => i.what), ['no screenshot of the component whose look changed']);
  assert.equal(r.json.smallVisual, true);
  write(root, 'libs/ui/src/list/list.scss', '.list { gap: 4px; }\n');
  const wide = run('delivery/ready.mjs', { cwd: root, args: ['d1', '--json'] });
  assert.ok(wide.json.items.some((i) => i.kind === 'manual test'), 'two components: the manual test list again');
});

test('fix-size.mjs: a small fix next to the named lines skips the second review; one elsewhere does not', () => {
  const root = repo();
  write(root, 'src/a.ts', Array.from({ length: 60 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n');
  write(root, 'src/b.ts', 'export const b = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  const lines = fs.readFileSync(path.join(root, 'src/a.ts'), 'utf8').split('\n');
  lines[39] = 'const v39 = 390;';
  fs.writeFileSync(path.join(root, 'src/a.ts'), lines.join('\n'));
  assert.deepEqual({ ...fixSize(root, ['src/a.ts:40']), hunks: undefined, outside: undefined }, { small: true, confined: true, lines: 2, max: 20, hunks: undefined, outside: undefined });
  const cli = run('checks/fix-size.mjs', { cwd: root, args: ['--findings', 'src/a.ts:40'] });
  assert.equal(cli.code, 0, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /Skip the second review and say so in the report/);
  assert.equal(fixSize(root, ['src/a.ts:10']).confined, false, 'far from the finding');
  write(root, 'src/b.ts', 'export const b = 2;\n');
  assert.equal(fixSize(root, ['src/a.ts:40']).confined, false, 'a file no finding named');
  write(root, 'src/c.ts', 'new\n');
  assert.equal(run('checks/fix-size.mjs', { cwd: root, args: ['--findings', 'src/a.ts:40,src/b.ts:1'] }).code, 1, 'a new file');
  fs.rmSync(path.join(root, 'src/c.ts'));
  fs.writeFileSync(path.join(root, 'src/a.ts'), lines.map((l, i) => (i > 20 && i < 45 ? `${l} // x` : l)).join('\n'));
  assert.equal(fixSize(root, ['src/a.ts:30', 'src/b.ts:1']).small, false, 'over 20 changed lines');
});

const SINGLE = { commits: { convention: 'conventional', landing: 'single', changeLines: '- [{type}] {text}' } };
function single() {
  const root = repo(SINGLE);
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-1');
  return root;
}
const commitMsg = (root, file, msg) => { write(root, file, `${file}\n`); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', msg); };

test('commit.mjs squash with no message file keeps the first message and the later change lines', () => {
  const root = single();
  commitMsg(root, 'a.txt', 'feat(ui): tree width\n\n- [feat] tree takes a max width\n\nRefs: DEV-1');
  commitMsg(root, 'b.txt', 'fix(ui): review fixes\n\n- [fix] tree keeps its scroll');
  const msg = squashMessage(root, SINGLE, branchCommits(root, SINGLE).commits);
  assert.equal(msg, 'feat(ui): tree width\n\n- [feat] tree takes a max width\n- [fix] tree keeps its scroll\n\nRefs: DEV-1\n');
  const p = run('delivery/push.mjs', { cwd: root, args: ['--json', '--dry-run'] });
  assert.equal(p.code, 1);
  assert.match(p.json.problems.join(' '), /2 commits[\s\S]*push\.mjs" --squash` \(it joins them with commit\.mjs squash/);
  const s = run('commits/commit.mjs', { cwd: root, args: ['squash'] });
  assert.equal(s.code, 0, s.stdout + s.stderr);
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '1');
  assert.equal(git(root, 'log', '-1', '--format=%B').trim(), msg.trim());
});

test('push.mjs --squash joins the branch\'s own commits and pushes; another author\'s commit waits for the person', () => {
  const root = single();
  commitMsg(root, 'a.txt', 'feat(ui): tree width\n\n- [feat] tree takes a max width');
  assert.equal(run('delivery/push.mjs', { cwd: root }).code, 0, 'published');
  commitMsg(root, 'b.txt', 'fix(ui): more\n\n- [fix] scroll kept');
  const dry = run('delivery/push.mjs', { cwd: root, args: ['--squash', '--dry-run', '--json'] });
  assert.equal(dry.code, 0, dry.stdout + dry.stderr);
  assert.deepEqual(dry.json.squashed, { commits: 2, published: true, done: false });
  assert.match(dry.json.command, /--force-with-lease/, 'the old commits are on the remote: a lease');
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '2', 'a dry run squashes nothing');
  const r = run('delivery/push.mjs', { cwd: root, args: ['--squash', '--json'] });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '1');
  assert.equal(git(root, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'origin/DEV-1'));
  write(root, 'c.txt', 'c\n'); git(root, 'add', '-A');
  git(root, '-c', 'user.email=other@example.com', 'commit', '-q', '-m', 'fix(ui): by someone else');
  const other = run('delivery/push.mjs', { cwd: root, args: ['--squash', '--dry-run'] });
  assert.equal(other.code, 1);
  assert.match(other.stderr, /another author/);
  assert.match(run('delivery/push.mjs', { cwd: root, args: ['--json', '--dry-run'] }).json.problems.join(' '), /1 of them by another author[\s\S]*ask the person/);
});

// Key terms and the scripts each skill names, not whole sentences: the skills' wording may change.
test('skills: one component\'s look, a one-key config tweak, the second review and the squash say the new rules', () => {
  const hr = read('skills/handling-requests/SKILL.md');
  assert.match(hr, /one-key/i);
  assert.doesNotMatch(hr, /an edit to a workspace-wide file \(`nx\.json`, a root `tsconfig` or `package\.json`, the CI pipeline\) or to another project's config, which counts as one more project affected/);
  const look = /\bcomponent'?s?\b[^.\n]{0,30}\blook\b/i;
  assert.match(read('skills/handling-requests/references/paths.md'), look);
  assert.match(read('skills/capturing-evidence/SKILL.md'), look);
  assert.match(read('skills/reviewing/SKILL.md'), /fix-size\.mjs/);
  assert.match(read('skills/writing-commit-messages/SKILL.md'), /push\.mjs"?[^\n]*--squash/);
  assert.match(read('skills/tuning-pipelines/SKILL.md'), /one-key/i);
});

test('exit gate: a session whose own change is one component\'s look gets the open delivery\'s evidence as context, not as owed', async () => {
  const { recordSessionStart, recordWrite } = await import('../../scripts/lib/session-work.mjs');
  const root = repo({ commands: { affectedChecks: [], fullCheck: [] }, files: { unitFolders: false, unitTests: false }, ui: { storybookUrl: 'http://localhost:{port}' } });
  git(root, 'checkout', '-q', '-b', 'd1');
  // The delivery's own work, before this session: a component class and its style, in two folders.
  write(root, 'libs/ui/src/list/list.component.ts', 'export class List {}\n');
  write(root, 'libs/ui/src/list/list.scss', '.list { gap: 4px; }\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'delivery work');
  write(root, '.zero-friction/deliveries/d1/plan.md', PLAN.replace('Files: libs/ui/src/tree/**', 'Files: libs/ui/src/**'));
  const session = `small-look-${process.pid}-${Date.now()}`;
  recordSessionStart(root, session);
  write(root, 'libs/ui/src/tree/tree.scss', '.tree { max-width: 320px; }\n');
  recordWrite(session, null, [path.join(root, 'libs/ui/src/tree/tree.scss')]);
  const note = run('hooks/exit-gate.mjs', { input: { cwd: root, session_id: session, hook_event_name: 'Stop' } }).json?.reason || '';
  assert.match(note, /Delivery d1 is not ready/, note);
  assert.match(note, /The delivery's plan, as context[\s\S]*- (evidence|manual test):/);
  assert.doesNotMatch(note.split("The delivery's plan, as context")[0], /- (evidence|manual test):/, 'not among what this change owes');
});
