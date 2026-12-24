import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';

// The person's setup: default branch main (master in the real project) published on origin, an issue branch DEV-1006
// one commit on top of it, deliveries in worktrees that start from DEV-1006, one commit per branch.
function project(config = {}) {
  const made = repo({ gitHost: { baseBranch: 'main' }, ...config });
  const root = path.join(tmp('zf-parent-'), 'app');
  fs.renameSync(made, root);
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-1006');
  write(root, 'dev.txt', 'angular update\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'feat(ui): angular update');
  git(root, 'checkout', '-q', 'main');
  return root;
}
const SINGLE = { commits: { convention: 'conventional', landing: 'single' } };
const wt = (cwd, ...args) => run('worktree/wt.mjs', { args, cwd });
const base = (cwd, ...args) => run('delivery/worktree-base.mjs', { args, cwd });
const message = (text) => write(tmp('zf-msg-'), 'msg.txt', text);

test('a worktree started from DEV-1006 counts its own commits from DEV-1006, also after DEV-1006 is amended or the worktree moves', () => {
  const root = project({ ...SINGLE, paths: { frozen: ['frozen/**'] } });
  // DEV-1006's own commit touches a frozen file: that is DEV-1006's business, not the delivery's.
  write(root, 'frozen/v1.md', 'v1\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'docs: v1 guide'); git(root, 'push', '-q', 'origin', 'main');
  git(root, 'checkout', '-q', 'DEV-1006'); git(root, 'rebase', '-q', 'main');
  write(root, 'frozen/v1.md', 'v1 fixed by DEV-1006\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '--no-edit');
  git(root, 'checkout', '-q', 'main');
  assert.equal(base(root, 'set', 'DEV-1006').code, 0);
  const made = wt(root, 'create', 'LIB-A');
  assert.equal(made.code, 0, made.stderr);
  const a = made.stdout.trim();
  assert.equal(git(root, 'config', '--get', 'branch.LIB-A.zfBase'), 'DEV-1006');
  assert.equal(git(root, 'config', '--get', 'branch.LIB-A.zfBaseCommit'), git(root, 'rev-parse', 'DEV-1006'));
  const msg = message('feat(ui): lib a\n');
  write(a, 'a.txt', '1\n'); git(a, 'add', '-A');
  const first = run('commits/commit.mjs', { args: ['--file', msg, '--dry-run', '--json'], cwd: a });
  assert.equal(first.json.action, 'commit', 'the first commit is the delivery\'s own, not an amend of DEV-1006\'s');
  assert.equal(first.json.commits, 0);
  assert.equal(run('commits/commit.mjs', { args: ['--file', msg], cwd: a }).code, 0);
  write(a, 'b.txt', '2\n'); git(a, 'add', '-A');
  assert.equal(run('commits/commit.mjs', { args: ['--file', msg, '--dry-run', '--json'], cwd: a }).json.action, 'amend');
  assert.equal(run('commits/commit.mjs', { args: ['--file', msg], cwd: a }).code, 0);
  assert.equal(git(a, 'rev-parse', 'HEAD~1'), git(root, 'rev-parse', 'DEV-1006'), 'DEV-1006\'s commit is untouched under the delivery\'s');
  assert.equal(run('commits/commit.mjs', { args: ['count'], cwd: a }).code, 0);
  const push = run('delivery/push.mjs', { args: ['--dry-run', '--json'], cwd: a });
  assert.equal(push.code, 0, push.stdout);
  // DEV-1006 is amended after the worktree started: its old commit is only on LIB-A now, still not LIB-A's own.
  git(root, 'checkout', '-q', 'DEV-1006'); write(root, 'dev.txt', 'angular update, amended\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '--no-edit'); git(root, 'checkout', '-q', 'main');
  assert.match(run('commits/commit.mjs', { args: ['count'], cwd: a }).stdout, /^1 commit/);
  assert.match(base(a, 'show').stdout, /LIB-A started from DEV-1006.*recorded \(the base was rewritten\)/);
  // The record is keyed by branch, so moving the folder keeps it.
  const moved = path.join(path.dirname(a), 'moved-LIB-A');
  git(root, 'worktree', 'move', a, moved);
  assert.equal(run('commits/commit.mjs', { args: ['count', '--json'], cwd: moved }).json.commits, 1);
  // Rebased onto the amended DEV-1006: the merge-base takes over.
  git(moved, 'rebase', '-q', '--onto', 'DEV-1006', git(root, 'config', '--get', 'branch.LIB-A.zfBaseCommit'));
  const after = run('commits/commit.mjs', { args: ['count', '--json'], cwd: moved }).json;
  assert.equal(after.commits, 1);
  assert.equal(after.base, git(root, 'rev-parse', 'DEV-1006'));
});

test('a branch with no record falls back to gitHost.baseBranch, and worktree-base.mjs record fixes it', () => {
  const root = project(SINGLE);
  git(root, 'branch', 'OLD', 'DEV-1006');
  git(root, 'checkout', '-q', 'OLD');
  assert.equal(run('commits/commit.mjs', { args: ['count', '--json'], cwd: root }).json.commits, 1, 'DEV-1006\'s commit counted, as before records');
  const r = base(root, 'record', 'DEV-1006', '--json');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.commit, git(root, 'rev-parse', 'DEV-1006'));
  assert.equal(run('commits/commit.mjs', { args: ['count', '--json'], cwd: root }).json.commits, 0);
  assert.equal(base(root, 'of', '--json').json.base, 'DEV-1006');
  assert.notEqual(base(root, 'record', 'OLD').code, 0, 'a branch cannot start from itself');
});

test('integrate goes to the recorded base and, with landing single, folds into its one commit where it is checked out', () => {
  const root = project(SINGLE);
  // DEV-1006 lives in its own worktree, as in the person's setup; the main checkout stays on main.
  const dev = wt(root, 'create', 'DEV-1006').stdout.trim();
  assert.equal(git(dev, 'rev-parse', '--abbrev-ref', 'HEAD'), 'DEV-1006');
  assert.equal(base(root, 'set', 'DEV-1006').code, 0);
  const prep = run('delivery/assemble-delivery.mjs', { args: ['LIBS', '--prepare', '--json'], cwd: root });
  assert.equal(prep.code, 0, prep.stderr);
  assert.equal(git(root, 'config', '--get', 'branch.delivery/LIBS.zfBase'), 'DEV-1006', 'the delivery branch started from the base that was set');
  assert.equal(base(root, 'of', 'delivery/LIBS').stdout.trim(), 'DEV-1006');
  const blk = wt(root, 'create', 'LIBS-a').stdout.trim();
  write(blk, 'a.txt', 'a\n'); git(blk, 'add', '-A'); git(blk, 'commit', '-q', '-m', 'feat(ui): a');
  assert.equal(run('delivery/assemble-delivery.mjs', { args: ['LIBS', '--branches', 'LIBS-a'], cwd: root }).code, 0);
  // DEV-1006 is amended meanwhile: its old commit, under the delivery, must not come back.
  write(dev, 'dev.txt', 'angular update, amended\n'); git(dev, 'add', '-A'); git(dev, 'commit', '-q', '--amend', '--no-edit');
  const plan = run('delivery/integrate.mjs', { args: ['delivery/LIBS', '--json'], cwd: root });
  assert.equal(plan.code, 0, plan.stderr);
  assert.equal(plan.json.base, 'DEV-1006');
  assert.equal(plan.json.action, 'amend');
  assert.deepEqual(plan.json.files, ['a.txt'], 'only the delivery\'s own files');
  const mainBefore = git(root, 'rev-parse', 'main');
  const done = run('delivery/integrate.mjs', { args: ['delivery/LIBS', '--confirm', '--json'], cwd: root });
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.at, dev, 'changed in DEV-1006\'s own worktree');
  assert.equal(git(root, 'rev-list', '--count', 'main..DEV-1006'), '1', 'still one commit on DEV-1006');
  assert.equal(git(root, 'log', '-1', '--format=%s', 'DEV-1006'), 'feat(ui): angular update', 'its message kept');
  assert.equal(fs.readFileSync(path.join(dev, 'a.txt'), 'utf8'), 'a\n');
  assert.equal(fs.readFileSync(path.join(dev, 'dev.txt'), 'utf8'), 'angular update, amended\n');
  assert.equal(git(dev, 'status', '--porcelain'), '');
  assert.equal(git(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git(root, 'rev-parse', 'main'), mainBefore);
  assert.ok(done.json.branchDeleted);
});

test('integrate with landing squash adds one commit to the recorded base; --base still wins', () => {
  const root = project({ commits: { convention: 'conventional', landing: 'squash' } });
  const d = wt(root, 'create', 'delivery-x', '--base', 'DEV-1006').stdout.trim();
  write(d, 'x.txt', 'x\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'feat(ui): x');
  assert.equal(run('delivery/integrate.mjs', { args: ['delivery-x', '--json'], cwd: root }).json.base, 'DEV-1006');
  assert.equal(run('delivery/integrate.mjs', { args: ['delivery-x', '--base', 'main', '--json'], cwd: root }).json.base, 'main');
  const done = run('delivery/integrate.mjs', { args: ['delivery-x', '--confirm', '--message', 'feat(ui): deliver x', '--json'], cwd: root });
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.json.action, 'commit');
  assert.equal(git(root, 'rev-list', '--count', 'main..DEV-1006'), '2');
  assert.equal(git(root, 'log', '-1', '--format=%s', 'DEV-1006'), 'feat(ui): deliver x');
});

test('a new worktree gets the trust of the checkout it was made from, never trust that was not there', () => {
  const root = project();
  const conf = tmp('zf-conf-');
  const file = path.join(conf, '.claude.json');
  fs.writeFileSync(file, JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true, allowedTools: ['Bash'] } } }));
  const a = run('worktree/wt.mjs', { args: ['create', 'T-1'], cwd: root, env: { CLAUDE_CONFIG_DIR: conf } });
  assert.equal(a.code, 0, a.stderr);
  const projects = JSON.parse(fs.readFileSync(file, 'utf8')).projects;
  assert.deepEqual(projects[a.stdout.trim()], { hasTrustDialogAccepted: true }, 'only the trust, not the checkout\'s other settings');
  assert.deepEqual(projects[root], { hasTrustDialogAccepted: true, allowedTools: ['Bash'] }, 'the checkout keeps its entry');
  assert.match(a.stderr, /trust of .* given to/);
  fs.writeFileSync(file, JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: false } } }));
  const b = run('hooks/worktree-create.mjs', { input: { name: 'T-2', cwd: root }, env: { CLAUDE_CONFIG_DIR: conf } });
  assert.equal(b.code, 0, b.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).projects[b.stdout.trim()], undefined);
});

test('a checkout with no config takes the config of the branch the worktree starts from, and says when neither has one', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'DEV-1006');
  write(root, '.zero-friction/config.json', JSON.stringify({ worktree: { branchPrefix: 'wt-', portBase: 7000, portsPerSlot: 5, install: 'node -e "require(\'fs\').writeFileSync(\'installed.txt\', \'yes\')"' } }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'set up the plugin');
  git(root, 'checkout', '-q', 'main');
  assert.ok(!fs.existsSync(path.join(root, '.zero-friction/config.json')), 'main was never set up');
  assert.equal(base(root, 'set', 'DEV-1006').code, 0);
  const a = wt(root, 'create', 'LIB-B', '--json');
  assert.equal(a.code, 0, a.stderr);
  assert.match(a.stderr, /no \.zero-friction\/config\.json; using the one on DEV-1006/);
  assert.equal(git(a.json.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'wt-LIB-B', 'branchPrefix from DEV-1006\'s config');
  assert.equal(fs.readFileSync(path.join(a.json.path, 'installed.txt'), 'utf8'), 'yes', 'its install ran');
  assert.equal(a.json.ports.storybook, 7000 + 5 * a.json.slot, 'its ports');
  base(root, 'clear');
  const b = wt(root, 'create', 'PLAIN');
  assert.equal(b.code, 0, b.stderr);
  assert.match(b.stderr, /install \(worktree\.install\) and ports \(worktree\.ports\) were skipped/);
});
