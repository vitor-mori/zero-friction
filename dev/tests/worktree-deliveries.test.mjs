// Deliveries in worktrees: plans made or left in one, block reports reaching the main checkout, delivery worktrees
// following worktree.dir, integrate run from or against a worktree, and an implementer committing its block.
// The worktrees themselves are in worktrees.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { write, git, run, outsideWorktrees as outside } from './helpers.mjs';

const wt = (cwd, ...args) => run('worktree/wt.mjs', { args, cwd });
const guard = (input) => run('hooks/write-guard.mjs', { input }).json?.hookSpecificOutput?.permissionDecision || 'allow';

test('delivery worktrees follow worktree.dir, and integrate removes them wherever they are', () => {
  const { root, dir } = outside();
  const r = run('delivery/assemble-delivery.mjs', { args: ['DLV-9', '--prepare', '--base', 'main', '--json'], cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.worktree, path.join(dir, 'delivery-DLV-9'));
  run('delivery/worktree-base.mjs', { args: ['clear'], cwd: root });
  const blk = wt(root, 'create', 'blk').stdout.trim();
  write(blk, 'b.txt', 'b'); git(blk, 'add', '-A'); git(blk, 'commit', '-q', '-m', 'block');
  assert.equal(run('delivery/assemble-delivery.mjs', { args: ['DLV-9', '--branches', 'blk', '--base', 'main'], cwd: root }).code, 0);
  const i = run('delivery/integrate.mjs', { args: ['delivery/DLV-9', '--base', 'main', '--confirm', '--json'], cwd: root });
  assert.equal(i.code, 0, i.stderr);
  assert.ok(i.json.branchDeleted, 'the branch could be deleted because its worktree outside the repository was removed');
  assert.ok(!fs.existsSync(path.join(dir, 'delivery-DLV-9')));
});

test('block reports written in a worktree outside the repository reach the main checkout', async () => {
  const { pullBlocksFromWorktrees } = await import('../../scripts/lib/delivery.mjs');
  const { root } = outside();
  const made = wt(root, 'create', 'agent-1').stdout.trim();
  const D = '.zero-friction/deliveries/DLV-2';
  write(root, `${D}/a.md`, '# a\n\nStatus: pending\nSummary: -\n');
  write(made, `${D}/a.md`, '# a\n\nStatus: done\nSummary: A finished.\n');
  assert.deepEqual(pullBlocksFromWorktrees(root, path.join(root, D)), ['agent-1/a.md']);
  assert.match(fs.readFileSync(path.join(root, D, 'a.md'), 'utf8'), /Status: done/);
});

// A session working in an issue's worktree outside the repository (worktree.dir), the main checkout on the base branch.
function issueWorktree() {
  const { root, dir } = outside();
  write(root, '.gitignore', '.env\n.zero-friction/deliveries/\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'ignore plans');
  const issue = wt(root, 'create', 'ACME-100').stdout.trim();
  return { root, dir, issue };
}

test('a plan made in a worktree outside the repository stays in that worktree, and every delivery script finds it there', async () => {
  const { root, issue } = issueWorktree();
  const made = run('delivery/init-delivery.mjs', { args: ['ai-providers', 'AI providers', '--blocks', 'api,ui'], cwd: issue });
  assert.equal(made.code, 0, made.stderr);
  assert.equal(made.stdout.trim(), '.zero-friction/deliveries/ai-providers', 'relative to the worktree');
  assert.ok(fs.existsSync(path.join(issue, '.zero-friction/deliveries/ai-providers/plan.md')), 'the plan is in the worktree');
  assert.ok(!fs.existsSync(path.join(root, '.zero-friction/deliveries')), 'nothing in the main checkout');
  // The block worktree an implementer runs in finds the plan of the checkout the run started from.
  const { deliveryDir } = await import('../../scripts/lib/config.mjs');
  const blk = wt(root, 'create', 'ai-providers-api').stdout.trim();
  assert.equal(deliveryDir(blk, 'ai-providers'), path.join(issue, '.zero-friction/deliveries/ai-providers'));
  assert.equal(guard({ cwd: blk, tool_name: 'Write', tool_input: { file_path: path.join(issue, '.zero-friction/deliveries/ai-providers/api.md') } }), 'allow', 'the shared state channel is the plan\'s checkout');
  assert.equal(guard({ cwd: blk, tool_name: 'Edit', tool_input: { file_path: path.join(issue, 'README.md') } }), 'deny', 'nothing else in that checkout');
  write(blk, '.zero-friction/deliveries/ai-providers/api.md', '# Block: api\n\nStatus: done\nSummary: API done.\nNext step: none\n');
  const merged = run('delivery/merge-block-states.mjs', { args: ['ai-providers'], cwd: issue });
  assert.equal(merged.code, 0, merged.stderr);
  assert.match(fs.readFileSync(path.join(issue, '.zero-friction/deliveries/ai-providers/plan.md'), 'utf8'), /api \(done\): API done\./);
  // Listed from the worktree as its own, and from the main checkout as the worktree's.
  const here = run('delivery/status.mjs', { args: ['--json'], cwd: issue }).json;
  assert.deepEqual(here.map((r) => [r.id, r.where, r.dir]), [['ai-providers', 'here', path.join(issue, '.zero-friction/deliveries/ai-providers')]]);
  const fromMain = run('delivery/status.mjs', { args: ['--json'], cwd: root }).json;
  assert.deepEqual(fromMain.map((r) => [r.id, r.where]), [['ai-providers', issue]]);
  // A worktree that holds an open plan git does not track is never removed with it.
  const kept = wt(root, 'remove', issue);
  assert.ok(fs.existsSync(path.join(issue, '.zero-friction/deliveries/ai-providers/plan.md')), kept.stdout + kept.stderr);
  // Closing from the worktree deletes the folder there.
  const closed = run('delivery/close-plan.mjs', { args: ['ai-providers', '--force'], cwd: issue });
  assert.equal(closed.code, 0, closed.stdout + closed.stderr);
  assert.ok(!fs.existsSync(path.join(issue, '.zero-friction/deliveries/ai-providers')));
});

test('a plan left in the main checkout is still found from a worktree, named at session start, and never duplicated', async () => {
  const { root, issue } = issueWorktree();
  assert.equal(run('delivery/init-delivery.mjs', { args: ['old-plan', 'Old'], cwd: root }).code, 0);
  const { deliveryDir } = await import('../../scripts/lib/config.mjs');
  assert.equal(deliveryDir(issue, 'old-plan'), path.join(root, '.zero-friction/deliveries/old-plan'));
  const again = run('delivery/init-delivery.mjs', { args: ['old-plan', 'Old'], cwd: issue });
  assert.equal(again.code, 1);
  assert.match(again.stderr, /already exists in another checkout/);
  const ctx = run('hooks/session-start.mjs', { input: { cwd: issue, source: 'startup' }, cwd: issue }).stdout;
  assert.match(ctx, /Plans in the main checkout .*old-plan/);
});

test('with deliveriesInGit the plan made in a worktree is committed on its branch, and the pre-PR check sees it there', () => {
  const { root } = outside();
  const branch = wt(root, 'create', 'DEV-7').stdout.trim();
  assert.equal(run('delivery/init-delivery.mjs', { args: ['DEV-7', 'Work'], cwd: branch }).code, 0);
  git(branch, 'add', '-A'); git(branch, 'commit', '-q', '-m', 'plan');
  assert.match(git(branch, 'ls-files', '.zero-friction/deliveries'), /DEV-7\/plan\.md/);
  assert.equal(git(root, 'ls-files', '.zero-friction/deliveries'), '', 'the base branch never gets it');
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: branch }).code, 1);
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: root }).code, 0);
});

test('integrate refuses work left uncommitted in the branch\'s worktree and marks the worktree it runs in', () => {
  const { root } = outside();
  const w = wt(root, 'create', 'feat').stdout.trim();
  write(w, 'f.txt', 'f\n'); git(w, 'add', '-A'); git(w, 'commit', '-q', '-m', 'f');
  write(w, 'loose.txt', 'x\n');
  const refused = run('delivery/integrate.mjs', { args: ['feat', '--base', 'main', '--confirm', '--json'], cwd: root });
  assert.equal(refused.code, 1); assert.match(refused.stderr, /loose\.txt/);
  fs.rmSync(path.join(w, 'loose.txt'));
  const r = run('delivery/integrate.mjs', { args: ['feat', '--base', 'main', '--confirm', '--json'], cwd: w });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.worktree, 'marked');
  assert.equal(git(root, 'show', 'main:f.txt'), 'f');
  const out = run('delivery/integrate.mjs', { args: ['feat', '--base', 'main', '--confirm'], cwd: w });
  assert.notEqual(out.code, 0, 'nothing left to integrate');
});

test('integrate run inside the branch\'s worktree never puts the base there, and a base reset after the mark keeps the branch', async () => {
  const { sweepWorktrees } = await import('../../scripts/lib/worktrees.mjs');
  const { root } = outside();
  const cfg = { worktree: { dir: '../worktrees/{repo}' } };
  git(root, 'branch', 'DEV');
  const w = wt(root, 'create', 'feat', '--base', 'DEV').stdout.trim();
  write(w, 'f.txt', 'f\n'); git(w, 'add', '-A'); git(w, 'commit', '-q', '-m', 'f');
  const r = run('delivery/integrate.mjs', { args: ['feat', '--base', 'DEV', '--confirm', '--json'], cwd: w });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.at, root, 'the base is checked out in the main checkout');
  assert.equal(git(w, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat');
  assert.equal(r.json.worktree, 'marked');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the main checkout is back on its branch');
  // The integration is undone before the sweep: the mark no longer vouches for the work, so the branch stays.
  git(root, 'branch', '-f', 'DEV', 'DEV~1');
  assert.deepEqual(sweepWorktrees(root, Date.now() + 2 * 3600e3, 6, cfg, { current: root }), []);
  assert.ok(fs.existsSync(w)); assert.notEqual(git(root, 'branch', '--list', 'feat'), '');
  assert.notEqual(git(root, 'branch', '--list', 'DEV'), '');
});

test('an implementer is asked once to commit its block, and a staged hand-over goes through', () => {
  const { root } = outside();
  write(root, '.zero-friction/config.json', JSON.stringify({ worktree: { dir: '../worktrees/{repo}' }, commands: { affectedChecks: [] }, files: { unitFolders: false, unitTests: false } }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'no checks');
  const w = wt(root, 'create', 'blk').stdout.trim();
  write(w, 'b.txt', 'b\n');
  const input = { cwd: w, session_id: `ic-${Date.now()}`, agent_id: 'a1', agent_type: 'zero-friction:implementer', hook_event_name: 'SubagentStop' };
  const a = run('hooks/exit-gate.mjs', { input });
  assert.equal(a.json?.decision, 'block', a.stderr); assert.match(a.json.reason, /not committed \(b\.txt\)/);
  assert.match(a.json.reason, /If your task says not to commit, or the commit is denied/);
  assert.doesNotMatch(run('hooks/exit-gate.mjs', { input }).json?.reason || '', /not committed/, 'asked once: an agent that may not commit does not loop');
  // A block handed over staged (a delivery with no commit) goes through for another agent at once.
  write(w, 'c.txt', 'c\n'); git(w, 'add', '-A');
  const staged = run('hooks/exit-gate.mjs', { input: { ...input, agent_id: 'a2', session_id: `ic2-${Date.now()}` } });
  assert.doesNotMatch(staged.json?.reason || '', /not committed/);
  git(w, 'commit', '-q', '-m', 'block');
  const after = run('hooks/exit-gate.mjs', { input: { ...input, agent_id: 'a3' } });
  assert.doesNotMatch(after.json?.reason || '', /not committed/);
});
