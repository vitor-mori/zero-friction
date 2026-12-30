import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { remoteName, pushCommand, branchDeliveries, pushArgs, lastPushed, incorporated } from '../../scripts/delivery/push.mjs';
import { shellQuote } from '../../scripts/lib/run.mjs';

// A repo with a bare origin, the base branch published and a work branch checked out.
function withOrigin(config, branch = 'DEV-1') {
  const root = repo(config);
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', branch);
  return { root, bare };
}
const commit = (root, file, msg) => { write(root, file, `${msg}\n`); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', msg); };

test('remoteName strips the branch prefix and adds the remote prefix', () => {
  assert.equal(remoteName('worktree-DEV-1', { worktree: { branchPrefix: 'worktree-' } }), 'DEV-1');
  assert.equal(remoteName('DEV-1', { worktree: { remotePrefix: 'feature/' } }), 'feature/DEV-1');
  assert.equal(remoteName('DEV-1', {}), 'DEV-1');
});

test('push.mjs pushes the branch under its remote name, and refuses the base branch', () => {
  const { root, bare } = withOrigin({ gitHost: { baseBranch: 'main' }, worktree: { branchPrefix: 'wt-' } }, 'wt-DEV-7');
  commit(root, 'a.txt', 'work');
  const r = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.remoteBranch, 'DEV-7');
  assert.ok(git(bare, 'branch', '--list', 'DEV-7'), 'the remote has DEV-7');
  git(root, 'checkout', '-q', 'main');
  const base = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(base.code, 1);
  assert.match(base.json.problems.join(' '), /base branch/);
});

test('push.mjs refuses when a different local branch already has the remote name', () => {
  const { root } = withOrigin({ worktree: { branchPrefix: 'wt-' } }, 'DEV-2');
  git(root, 'checkout', '-q', '-b', 'wt-DEV-2');
  const r = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(r.code, 1);
  assert.match(r.json.problems.join(' '), /already named "DEV-2"/);
});

test('push.mjs with landing single refuses two commits; commit.mjs amends and squashes', () => {
  const { root } = withOrigin({ commits: { convention: 'conventional', landing: 'single' } });
  const msg = write(root, '../msg-single.txt', 'feat(ui): add a field\n');
  write(root, 'a.txt', '1\n'); git(root, 'add', '-A');
  assert.equal(run('commits/commit.mjs', { args: ['--file', msg], cwd: root }).code, 0);
  write(root, 'b.txt', '2\n'); git(root, 'add', '-A');
  const second = run('commits/commit.mjs', { args: ['--file', msg, '--json', '--dry-run'], cwd: root });
  assert.equal(second.json.action, 'amend', 'the second commit amends the first');
  assert.equal(run('commits/commit.mjs', { args: ['--file', msg], cwd: root }).code, 0);
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '1');
  commit(root, 'c.txt', 'extra commit by hand');
  const p = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(p.code, 1);
  assert.match(p.json.problems.join(' '), /2 commits/);
  assert.equal(run('commits/commit.mjs', { args: ['count'], cwd: root }).code, 1);
  assert.equal(run('commits/commit.mjs', { args: ['squash', '--file', msg], cwd: root }).code, 0);
  assert.equal(git(root, 'rev-list', '--count', 'main..HEAD'), '1');
  assert.equal(run('delivery/push.mjs', { args: ['--dry-run'], cwd: root }).code, 0);
});

test('commit.mjs refuses a message against the convention and runs the project command when set', () => {
  const { root } = withOrigin({ commits: { convention: 'conventional', command: 'node -e "require(\'fs\').writeFileSync(\'ran.txt\', require(\'fs\').readFileSync(process.argv[1], \'utf8\'))" {file}' } });
  const bad = write(root, '../msg-bad.txt', 'did stuff\n');
  assert.equal(run('commits/commit.mjs', { args: ['--file', bad], cwd: root }).code, 1);
  const good = write(root, '../msg-good.txt', 'fix(ui): keep the value\n');
  assert.equal(run('commits/commit.mjs', { args: ['--file', good], cwd: root }).code, 0);
  assert.match(fs.readFileSync(path.join(root, 'ran.txt'), 'utf8'), /fix\(ui\)/);
});

test('push.mjs refuses frozen files changed and mirrors out of sync; gitHost.push replaces git push', () => {
  const { root } = withOrigin({ paths: { frozen: ['guides/v1/**'] }, mirror: [{ from: '.agents/skills', to: '.claude/skills' }], gitHost: { push: 'echo pushing {branch} as {remoteBranch} {force}' } });
  git(root, 'checkout', '-q', 'main');
  write(root, 'guides/v1/guide.md', 'old\n'); write(root, '.agents/skills/a/SKILL.md', 'x\n'); write(root, '.claude/skills/a/SKILL.md', 'x\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base'); git(root, 'push', '-q', 'origin', 'main');
  git(root, 'checkout', '-q', 'DEV-1'); git(root, 'reset', '-q', '--hard', 'main');
  write(root, 'guides/v1/guide.md', 'changed\n'); write(root, 'guides/v2/guide.md', 'new\n'); write(root, '.agents/skills/a/SKILL.md', 'y\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'work');
  const r = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(r.code, 1);
  const text = r.json.problems.join('\n');
  assert.match(text, /guides\/v1\/guide\.md/); assert.doesNotMatch(text, /guides\/v2/, 'a new file under a frozen glob is fine');
  assert.match(text, /\.claude\/skills differs/);
  assert.equal(run('friction/mirror.mjs', { args: ['sync'], cwd: root }).code, 0);
  git(root, 'checkout', '-q', 'main', '--', 'guides/v1/guide.md');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'fix');
  const ok = run('delivery/push.mjs', { args: ['--force'], cwd: root });
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /pushing DEV-1 as DEV-1 --force/);
  assert.equal(pushCommand(root, { worktree: { remotePrefix: 'f/' } }, 'DEV-1', true).startsWith('git push --force-with-lease=f/DEV-1:'), true);
});

test('write guard refuses an edit to a frozen file and lets a new one through', () => {
  const root = repo({ paths: { frozen: ['guides/v1/**'] } });
  write(root, 'guides/v1/guide.md', 'old\n');
  const edit = run('hooks/write-guard.mjs', { input: { tool_name: 'Edit', cwd: root, tool_input: { file_path: path.join(root, 'guides/v1/guide.md') } } });
  assert.equal(edit.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(edit.json.hookSpecificOutput.permissionDecisionReason, /frozen/);
  const create = run('hooks/write-guard.mjs', { input: { tool_name: 'Write', cwd: root, tool_input: { file_path: path.join(root, 'guides/v1/new.md') } } });
  assert.equal(create.stdout, '');
});

test('push.mjs carries a committed plan when deliveriesInGit is on, and refuses it when off; the PR check still holds it', () => {
  const on = withOrigin({ deliveriesInGit: true }, 'DEV-8');
  commit(on.root, '.zero-friction/deliveries/DEV-8/plan.md', '# DEV-8 Work');
  const held = run('delivery/push.mjs', { args: ['--json'], cwd: on.root });
  assert.equal(held.code, 1, 'an open delivery that is not ready does not go as is');
  assert.match(held.json.problems.join(' '), /delivery DEV-8 not ready: review: no final review recorded/);
  const pushed = run('delivery/push.mjs', { args: ['--json', '--wip'], cwd: on.root });
  assert.equal(pushed.code, 0, pushed.stdout + pushed.stderr);
  assert.ok(git(on.bare, 'ls-tree', '-r', '--name-only', 'DEV-8').includes('.zero-friction/deliveries/DEV-8/plan.md'), 'the plan reached the remote');
  assert.equal(run('delivery/close-plan.mjs', { args: ['--check'], cwd: on.root }).code, 1, 'the PR waits until the plan is out');
  const off = withOrigin({}, 'DEV-9');
  commit(off.root, '.zero-friction/deliveries/DEV-9/plan.md', '# DEV-9 Work');
  const refused = run('delivery/push.mjs', { args: ['--json'], cwd: off.root });
  assert.equal(refused.code, 1);
  assert.match(refused.json.problems.join(' '), /delivery plans are in git/);
});

test('gitHost.push leaves a plain branch name unquoted, quotes others, and refuses one that needs quotes inside a quoted word', () => {
  const root = repo({});
  const cmd = (push, branch) => pushCommand(root, { gitHost: { push } }, branch, false);
  assert.equal(cmd('git push origin {branch}', 'feat/x'), 'git push origin feat/x', 'bare, plain');
  assert.equal(cmd('git push origin "{branch}"', 'feat/x'), 'git push origin feat/x', 'alone in quotes, plain');
  assert.equal(cmd('git push origin "{branch}:refs/heads/{remoteBranch}"', 'feat/x'), 'git push origin "feat/x:refs/heads/feat/x"', 'inside a quoted word, plain: no nested quotes');
  const odd = 'a b';
  assert.equal(cmd('git push origin {branch}', odd), `git push origin ${shellQuote(odd)}`);
  assert.equal(cmd("git push origin '{branch}'", odd), `git push origin ${shellQuote(odd)}`);
  assert.throws(() => cmd('git push origin "{branch}:refs/heads/{remoteBranch}"', odd), /inside a longer quoted word/);
  const { root: r2 } = withOrigin({ gitHost: { push: 'echo "{branch}:refs/heads/{remoteBranch}"' } }, 'a$b');
  const refused = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: r2 });
  assert.equal(refused.code, 1);
  assert.match(refused.json.problems.join(' '), /inside a longer quoted word/);
});

test('push.mjs holds delivery/<id> in its delivery worktree, whose plan lives in the checkout the run started from', () => {
  const { root } = withOrigin({}, 'DEV-5');
  write(root, '.git/info/exclude', '.zero-friction/deliveries/\n');
  write(root, '.zero-friction/deliveries/D5/plan.md', '# D5 Work\n\n- [ ] open item\n');
  const wt = path.join(tmp('zf-dwt-'), 'delivery-D5');
  git(root, 'worktree', 'add', '-q', '-b', 'delivery/D5', wt, 'DEV-5');
  commit(wt, 'w.txt', 'work');
  const found = branchDeliveries(wt, {}, 'delivery/D5');
  assert.equal(found.length, 1);
  assert.equal(fs.realpathSync(found[0].dir), fs.realpathSync(path.join(root, '.zero-friction/deliveries/D5')));
  const held = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: wt });
  assert.equal(held.code, 1, held.stdout);
  assert.match(held.json.problems.join(' '), /delivery D5 not ready: plan: 1 of 1 item\(s\) still open/);
  assert.deepEqual(branchDeliveries(wt, {}, 'other'), [], 'only a delivery/<id> branch looks in other checkouts');
});

test('push.mjs and full-check.mjs name the untracked files a pass counted and HEAD lacks, without telling the agent to commit', () => {
  const { root } = withOrigin({ commands: { fullCheck: [{ name: 'ok', run: 'node -e "0"' }] }, fullCheckBeforePush: true }, 'DEV-6');
  commit(root, 'a.txt', 'work');
  write(root, 'stray.log', 'x\n');
  const fc = run('checks/full-check.mjs', { cwd: root });
  assert.equal(fc.code, 0);
  assert.match(fc.stdout, /recorded for the uncommitted changes .*once every one is staged as it is \(git add stray\.log\)/);
  const p = run('delivery/push.mjs', { args: ['--json', '--dry-run'], cwd: root });
  assert.equal(p.code, 1);
  const text = p.json.problems.join(' ');
  assert.match(text, /has not passed on this tree \(untracked files stray\.log are not in the commit: stage \(git add\), ignore or remove them\): it passed on the uncommitted changes/);
  assert.doesNotMatch(text, /commit what it fixes|run it again/);
});

test('push --force leases on the commit push.mjs itself last pushed, so a commit someone else put on the remote is not overwritten after a fetch', () => {
  const root = repo({});
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  assert.deepEqual(pushArgs(root, {}, 'DEV-3', true).slice(1, 2), ['--force-with-lease=DEV-3:'], 'first push: the branch must be absent');
  write(root, 'a.txt', '1\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'a');
  const first = run('delivery/push.mjs', { args: ['--json'], cwd: root });
  assert.equal(first.code, 0, first.stdout);
  const mine = git(root, 'rev-parse', 'HEAD');
  assert.equal(lastPushed(root, 'DEV-3'), mine);
  // Someone else (Nx Cloud's Self-Healing) pushes a commit; a fetch moves the tracking ref onto it.
  const other = tmp('zf-other-');
  git(other, 'clone', '-q', '-b', 'DEV-3', bare, '.');
  git(other, 'config', 'user.email', 'o@x'); git(other, 'config', 'user.name', 'O');
  write(other, 'b.txt', 'theirs\n'); git(other, 'add', '-A'); git(other, 'commit', '-qm', 'theirs'); git(other, 'push', '-q', 'origin', 'DEV-3');
  git(root, 'fetch', '-q', 'origin');
  write(root, 'a.txt', '2\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '-m', 'a');
  assert.equal(pushArgs(root, {}, 'DEV-3', true)[1], `--force-with-lease=DEV-3:${mine}`);
  const forced = run('delivery/push.mjs', { args: ['--json', '--force'], cwd: root });
  assert.equal(forced.code, 3, forced.stdout);
  assert.equal(git(bare, 'log', '-1', '--format=%s', 'DEV-3'), 'theirs', 'their commit is still there');
});

test('push --force leases on the fetched remote when this checkout built on it: another checkout of the branch (Windows and WSL) pushed, this one fetched, reset onto it and amended', () => {
  const root = repo({});
  const bare = tmp('zf-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'checkout', '-q', '-b', 'DEV-3');
  write(root, 'a.txt', '1\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'a');
  assert.equal(run('delivery/push.mjs', { args: ['--json'], cwd: root }).code, 0);
  const mine = git(root, 'rev-parse', 'HEAD');
  // The other checkout amends the one commit of the branch and pushes it.
  const other = tmp('zf-other-');
  git(other, 'clone', '-q', '-b', 'DEV-3', bare, '.');
  git(other, 'config', 'user.email', 'o@x'); git(other, 'config', 'user.name', 'O');
  write(other, 'b.txt', 'windows\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '--amend', '-m', 'a'); git(other, 'push', '-q', '--force', 'origin', 'DEV-3');
  const theirs = git(other, 'rev-parse', 'HEAD');
  git(root, 'fetch', '-q', 'origin');
  assert.equal(incorporated(root, 'DEV-3', theirs), false, 'fetched only: not taken in');
  assert.equal(pushArgs(root, {}, 'DEV-3', true)[1], `--force-with-lease=DEV-3:${mine}`);
  git(root, 'reset', '-q', '--hard', 'origin/DEV-3');
  write(root, 'a.txt', '2\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--amend', '-m', 'a');
  assert.equal(incorporated(root, 'DEV-3', theirs), true);
  assert.equal(pushArgs(root, {}, 'DEV-3', true)[1], `--force-with-lease=DEV-3:${theirs}`);
  const forced = run('delivery/push.mjs', { args: ['--json', '--force'], cwd: root });
  assert.equal(forced.code, 0, forced.stdout);
  assert.equal(git(bare, 'rev-parse', 'DEV-3'), git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(bare, 'show', 'DEV-3:b.txt'), 'windows', 'the other checkout\'s change is in');
});
