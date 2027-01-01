import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git } from './helpers.mjs';

const D = '.zero-friction/deliveries';

test('init-delivery creates plan and block files and refuses duplicates and bad ids', () => {
  const root = repo({});
  const r = run('delivery/init-delivery.mjs', { args: ['DLV-1', 'Outline border', '--specs', 'shared/form-field,components/select', '--blocks', 'form-field,select'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), `${D}/DLV-1`);
  const plan = fs.readFileSync(path.join(root, D, 'DLV-1/plan.md'), 'utf8');
  assert.match(plan, /^# DLV-1 Outline border/);
  assert.match(plan, /Specs: shared\/form-field, components\/select/);
  assert.match(fs.readFileSync(path.join(root, D, 'DLV-1/select.md'), 'utf8'), /# Block: select\n\nStatus: pending/);
  assert.equal(run('delivery/init-delivery.mjs', { args: ['DLV-1', 'again'], cwd: root }).code, 1);
  assert.equal(run('delivery/init-delivery.mjs', { args: ['../x', 'bad'], cwd: root }).code, 1);
});

function delivery(root, { blocks = {}, items = '- [x] a\n- [x] b', pending = 'none' } = {}) {
  write(root, `${D}/DLV-2/plan.md`, `# DLV-2 Select search\n\nSpecs: components/select\n\n## Blocks\n\n${items}\n\n## State (updated at every stop)\n\nSummary: Search added to the select.\nPending decisions: ${pending}\nNext step: deliver\n\n## Notes\nkeep me\n`);
  for (const [name, b] of Object.entries(blocks)) write(root, `${D}/DLV-2/${name}.md`, `# Block: ${name}\n\nStatus: ${b.status}\nSummary: ${b.summary || 'did it'}\nPending decisions: ${b.pending || 'none'}\nNext step: ${b.next || '-'}\nFiles: a.ts\nPublic API changed: ${b.api || 'no'}\n`);
}

test('status lists deliveries with blocks and pending decisions', () => {
  const root = repo({});
  delivery(root, { blocks: { search: { status: 'needs-decision', pending: '1. Debounce 300ms or 150ms? (recommend 300)' } }, items: '- [x] a\n- [ ] b' });
  const r = run('delivery/status.mjs', { args: ['--json'], cwd: root });
  const [d] = r.json;
  assert.equal(d.id, 'DLV-2'); assert.equal(d.title, 'Select search');
  assert.deepEqual(d.items, { done: 1, open: 1, total: 2 });
  assert.deepEqual(d.blocks, [{ name: 'search', status: 'needs-decision' }]);
  assert.equal(d.pendingDecisions[0].block, 'search');
  assert.match(run('delivery/status.mjs', { cwd: root }).stdout, /decision \(search\): 1. Debounce/);
  assert.match(run('delivery/status.mjs', { cwd: repo({}) }).stdout, /No open deliveries/);
});

test('merge-block-states rewrites only the State section', () => {
  const root = repo({});
  delivery(root, { blocks: { a: { status: 'done', summary: 'A done.', api: 'yes: new input placeholder' }, b: { status: 'needs-decision', pending: 'Radius 4 or 6? (recommend 4)', next: 'change b.scss' } } });
  const r = run('delivery/merge-block-states.mjs', { args: ['DLV-2', '--json'], cwd: root });
  assert.deepEqual(r.json, { id: 'DLV-2', blocks: 2, pendingDecisions: 1 });
  const plan = fs.readFileSync(path.join(root, D, 'DLV-2/plan.md'), 'utf8');
  assert.match(plan, /Summary: a \(done\): A done\. b \(needs-decision\)/);
  assert.match(plan, /Pending decisions: \n- b: Radius 4 or 6\?/);
  assert.match(plan, /Next step: b: change b.scss/);
  assert.match(plan, /Public API changed: a: new input placeholder/);
  assert.match(plan, /## Notes\nkeep me/);
  assert.equal((plan.match(/## State/g) || []).length, 1);
});

test('close-plan refuses open work, then closes and prints History rows', () => {
  const root = repo({});
  delivery(root, { items: '- [x] a\n- [ ] b' });
  const refused = run('delivery/close-plan.mjs', { args: ['DLV-2', '--json'], cwd: root });
  assert.equal(refused.code, 1);
  assert.equal(refused.json.closed, false);
  assert.ok(fs.existsSync(path.join(root, D, 'DLV-2')));
  delivery(root, { blocks: { search: { status: 'done' } } });
  const dry = run('delivery/close-plan.mjs', { args: ['DLV-2', '--dry-run', '--json'], cwd: root });
  assert.equal(dry.json.closed, false); assert.ok(fs.existsSync(path.join(root, D, 'DLV-2')));
  const ok = run('delivery/close-plan.mjs', { args: ['DLV-2', '--json'], cwd: root });
  assert.equal(ok.code, 0);
  assert.equal(ok.json.closed, true);
  assert.deepEqual(ok.json.rows[0].row.slice(1), ['Select search', 'Search added to the select.', 'DLV-2']);
  assert.equal(ok.json.rows[0].spec, 'components/select');
  assert.ok(!fs.existsSync(path.join(root, D, 'DLV-2')));
});

test('close-plan --force closes despite open items; --check finds committed plans', () => {
  const root = repo({ deliveriesInGit: true });
  delivery(root, { items: '- [ ] open' });
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'plan');
  const check = run('delivery/close-plan.mjs', { args: ['--check'], cwd: root });
  assert.equal(check.code, 1); assert.match(check.stderr, /DLV-2\/plan.md/);
  assert.equal(run('delivery/close-plan.mjs', { args: ['DLV-2', '--force'], cwd: root }).code, 0);
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: root }).code, 0, 'staged deletion counts as removed');
  git(root, 'commit', '-q', '-m', 'close');
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: root }).code, 0);
});

function blockBranch(root, name, file, content) {
  git(root, 'checkout', '-q', '-b', name, 'main');
  write(root, file, content); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', name);
  git(root, 'checkout', '-q', 'main');
}

test('assemble-delivery merges block branches in a worktree without switching the main checkout', () => {
  const root = repo({});
  blockBranch(root, 'worktree-D-a', 'a.txt', 'a\n');
  blockBranch(root, 'worktree-D-b', 'b.txt', 'b\n');
  const r = run('delivery/assemble-delivery.mjs', { args: ['D', '--branches', 'worktree-D-a,worktree-D-b', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.merged, ['worktree-D-a', 'worktree-D-b']);
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.ok(fs.existsSync(path.join(r.json.worktree, 'a.txt')) && fs.existsSync(path.join(r.json.worktree, 'b.txt')));
});

test('assemble-delivery stops at a conflict and names the files', () => {
  const root = repo({});
  blockBranch(root, 'x', 'same.txt', 'one\n');
  blockBranch(root, 'y', 'same.txt', 'two\n');
  const r = run('delivery/assemble-delivery.mjs', { args: ['C', '--branches', 'x,y', '--json'], cwd: root });
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.conflict, { branch: 'y', files: ['same.txt'] });
  assert.equal(git(r.json.worktree, 'status', '--porcelain'), '');
});

test('integrate only plans without --confirm, then squash-merges', () => {
  const root = repo({});
  blockBranch(root, 'delivery/E', 'e.txt', 'e\n');
  const plan = run('delivery/integrate.mjs', { args: ['delivery/E', '--json'], cwd: root });
  assert.equal(plan.json.done, false); assert.deepEqual(plan.json.files, ['e.txt']);
  assert.ok(!fs.existsSync(path.join(root, 'e.txt')));
  const done = run('delivery/integrate.mjs', { args: ['delivery/E', '--confirm', '--message', 'E: add e', '--json'], cwd: root });
  assert.equal(done.json.done, true, done.stderr);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'E: add e');
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(run('delivery/integrate.mjs', { args: ['delivery/E', '--confirm'], cwd: root }).code, 1, 'branch was deleted');
});

test('ports gives slot 0 in the main checkout and the slot file inside a worktree', () => {
  const root = repo({ worktree: { portBase: 8000, portsPerSlot: 5 } });
  assert.deepEqual(run('delivery/ports.mjs', { args: ['--json'], cwd: root }).json.ports.storybook, 8000);
  const wt = run('hooks/worktree-create.mjs', { args: ['--name', 'p'], cwd: root }).stdout.trim();
  assert.equal(run('delivery/ports.mjs', { args: ['--json'], cwd: wt }).json.slot, 1);
});

test('readDelivery does not count a decision twice when plan and block both hold it', async () => {
  const { readDelivery } = await import('../../scripts/lib/delivery.mjs');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-dup-'));
  const d = path.join(dir, 'DLV-7');
  fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'plan.md'), '# DLV-7 T\n\nSpecs: a/b\n\n## Blocks\n\n### s\n- [ ] x\n\n## State (updated at every stop)\n\nSummary: s\nPending decisions: 1. Radius? Recommend 4px.\nNext step: ask\n');
  fs.writeFileSync(path.join(d, 's.md'), '# Block: s\n\nStatus: needs-decision\nSummary: s\nPending decisions:\n1. Radius? Recommend 4px.\nNext step: n\nFiles: a\nPublic API changed: no\n');
  const r = readDelivery(d);
  assert.equal(r.pending.length, 1);
  assert.equal(r.pending[0].block, 's');
});

test('merge-block-states takes block files the implementers wrote inside their worktrees', () => {
  const root = repo({});
  delivery(root, { blocks: { a: { status: 'pending', summary: '-' }, b: { status: 'pending', summary: '-' } } });
  const main = fs.readFileSync(path.join(root, D, 'DLV-2/a.md'), 'utf8');
  write(root, `.claude/worktrees/agent-1/${D}/DLV-2/a.md`, main.replace(/Status: pending/, 'Status: done').replace(/Summary: -/, 'Summary: A finished.'));
  write(root, `.claude/worktrees/agent-1/${D}/DLV-2/plan.md`, 'stale copy');
  const r = run('delivery/merge-block-states.mjs', { args: ['DLV-2', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(root, D, 'DLV-2/a.md'), 'utf8'), /Status: done/);
  assert.match(fs.readFileSync(path.join(root, D, 'DLV-2/plan.md'), 'utf8'), /a \(done\): A finished\./);
  assert.doesNotMatch(fs.readFileSync(path.join(root, D, 'DLV-2/plan.md'), 'utf8'), /stale copy/);
});

test('integrate removes the delivery worktree so the branch can be deleted', () => {
  const root = repo({});
  blockBranch(root, 'worktree-F-a', 'f.txt', 'f\n');
  const a = run('delivery/assemble-delivery.mjs', { args: ['F', '--branches', 'worktree-F-a', '--json'], cwd: root });
  assert.equal(a.code, 0, a.stderr);
  const done = run('delivery/integrate.mjs', { args: ['delivery/F', '--confirm', '--json'], cwd: root });
  assert.equal(done.json.done, true, done.stderr);
  assert.equal(done.json.branchDeleted, true);
  assert.equal(git(root, 'branch', '--list', 'delivery/F'), '');
});

test('close-plan uses the configured issue pattern for the Issue column', async () => {
  const { historyRows } = await import('../../scripts/delivery/close-plan.mjs');
  const d = { id: 'zero-12', title: 't', state: { Summary: 's' }, specs: ['a/b'] };
  assert.equal(historyRows(d, '2026-01-01', { tracker: { issuePattern: 'zero-\\d+' } })[0].row[3], 'zero-12');
  assert.equal(historyRows({ ...d, id: 'editor-visual' }, '2026-01-01', {})[0].row[3], 'editor-visual', 'no key: the delivery id, so the row says which work wrote it');
  assert.equal(historyRows({ ...d, id: 'editor-visual' }, '2026-01-01', {}, { issueKey: 'ACME-100' })[0].row[3], 'ACME-100', 'the key of the branch or the branch it started from');
  assert.equal(historyRows({ ...d, id: 'editor-visual', issue: 'DEV-7' }, '2026-01-01', {}, { issueKey: 'ACME-100' })[0].row[3], 'DEV-7', 'the plan\'s Issue line wins');
  assert.equal(historyRows({ ...d, id: 'ABC-1' }, '2026-01-01', { tracker: { issuePattern: '(' } })[0].row[3], 'ABC-1');
});

test('init-delivery renders the plan template with a Reason line; History uses it, or the summary without block prefixes', async () => {
  const root = repo({});
  run('delivery/init-delivery.mjs', { args: ['DLV-5', 'Border', '--blocks', 'a,b', '--reason', 'forms looked inconsistent'], cwd: root });
  const plan = fs.readFileSync(path.join(root, D, 'DLV-5/plan.md'), 'utf8');
  assert.match(plan, /^Reason: forms looked inconsistent$/m);
  assert.match(plan, /### a\nFiles: \n[\s\S]*### b\n/);
  assert.doesNotMatch(plan, /\{\{/);
  const { historyRows } = await import('../../scripts/delivery/close-plan.mjs');
  const { readDelivery } = await import('../../scripts/lib/delivery.mjs');
  assert.equal(historyRows(readDelivery(path.join(root, D, 'DLV-5')), 'd', {})[0].row[2], 'forms looked inconsistent');
  const noReason = { id: 'x', title: 't', reason: '', specs: [], state: { Summary: 'main (done): Select now uses the outline border. extra (done): Docs.' } };
  assert.equal(historyRows(noReason, 'd', {})[0].row[2], 'Select now uses the outline border. Docs.');
});

test('close-plan marks a History row already written in the spec, so it is not added twice', () => {
  const root = repo({});
  delivery(root, { blocks: { search: { status: 'done' } } });
  write(root, 'docs/specs/components/select/spec.md', '# Select\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n| 2026-12-24 | Select search | Search added to the select. | DLV-2 |\n');
  const r = run('delivery/close-plan.mjs', { args: ['DLV-2', '--dry-run', '--json'], cwd: root });
  assert.equal(r.json.rows[0].present, true);
  assert.match(run('delivery/close-plan.mjs', { args: ['DLV-2', '--dry-run'], cwd: root }).stdout, /components\/select: already has a row for this delivery/);
  write(root, 'docs/specs/components/select/spec.md', '# Select\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n');
  assert.equal(run('delivery/close-plan.mjs', { args: ['DLV-2', '--dry-run', '--json'], cwd: root }).json.rows[0].present, undefined);
});

test('ports gives test runs their own ports, apart from the servers left running for the person', () => {
  const root = repo({ worktree: { portBase: 6100, portsPerSlot: 10 } });
  const r = run('delivery/ports.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.json.ports.app, 6101);
  assert.equal(r.json.testPorts.app, 7101);
  const off = run('delivery/ports.mjs', { args: ['--json'], cwd: repo({ worktree: { testPortOffset: 50 } }) });
  assert.equal(off.json.testPorts.e2e, off.json.ports.e2e + 50);
});
