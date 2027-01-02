import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { repo, write, git, run, tmp } from './helpers.mjs';
import { wantsHelp, usageOf } from '../../scripts/lib/args.mjs';
import { headAt, changedBetween } from '../../scripts/delivery/ready.mjs';
import { workingTree, treeError, unstaged } from '../../scripts/checks/full-check/tree.mjs';
import { namesOf } from '../../scripts/delivery/records/decision-record.mjs';
import { validateMocks, mockAnswer, normalizeScript } from '../../scripts/lib/video-script.mjs';

// Failures seen in two acme-design sessions on plugin 0.49.0 (PR #90, ACME-100, 2026-12-30).

test('--help never runs a script: it prints the usage at the top of the file (push.mjs --help once pushed)', () => {
  const root = repo({ gitHost: { kind: 'bitbucket' } });
  const bare = tmp('zf-remote-');
  git(bare, 'init', '-q', '--bare');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'checkout', '-q', '-b', 'DEV-1');
  for (const flag of ['--help', '-h']) {
    const r = run('delivery/push.mjs', { args: [flag], cwd: root });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^Pushes the current branch after the checks/);
  }
  assert.equal(git(bare, 'branch', '--list'), '', 'nothing reached the remote');
  assert.equal(wantsHelp(['--', '-h']), false, 'after --, the flag belongs to another command');
  assert.equal(usageOf('#!/usr/bin/env node\n// One.\n//   Usage: x\nimport a from "b";\n// not this'), 'One.\n  Usage: x');
});

test('write guard: a worktree session writes in the system temp folder (its scratchpad), not in another checkout', () => {
  const guard = (input) => { const r = run('hooks/write-guard.mjs', { input }); return r.json?.hookSpecificOutput?.permissionDecision || 'allow'; };
  const root = repo();
  const wt = path.join(root, '.claude/worktrees/ACME-100');
  git(root, 'worktree', 'add', '-q', '-b', 'ACME-100', wt);
  const scratch = path.join(tmp('claude-1000-'), 'scratchpad', 'msg.txt');
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: scratch } }), 'allow', 'a commit message draft in the scratchpad');
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: path.join(root, 'src/a.ts') } }), 'deny', 'the main checkout still stays out');
  const other = repo();
  assert.equal(guard({ cwd: wt, tool_name: 'Edit', tool_input: { file_path: path.join(other, 'src/a.ts') } }), 'deny', 'another repository is still another checkout');
});

test('records: the spec History rows the branch added count, even when the delivery\'s Files: lines name only code', async () => {
  const { records } = await import('../../scripts/delivery/records.mjs');
  const root = repo({ commands: { affectedChecks: [] } });
  write(root, 'docs/specs/components/select/spec.md', '---\ntargets: ["libs/ui/select/**"]\n---\n# Select\n\n## History\n\n| Date | Change | Reason | Issue |\n|---|---|---|---|\n');
  write(root, 'libs/ui/select/select.js', 'export const select = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base');
  const base = git(root, 'rev-parse', 'HEAD');
  const { config } = (await import('../../scripts/lib/config.mjs')).loadConfig(root);
  write(root, 'libs/ui/select/select.js', 'export const select = 2;\n');
  fs.appendFileSync(path.join(root, 'docs/specs/components/select/spec.md'), '| 2026-12-30 | Select takes free text | The autocomplete left | ACME-100 |\n');
  const only = new Set(['libs/ui/select/select.js']);
  const spec = records(root, config, { base, only }).items.find((i) => i.kind === 'spec');
  assert.equal(spec.status, 'present', spec.why);
  assert.deepEqual(namesOf('@nx/eslint:lint'), ['@nx/eslint:lint', '@nx/eslint'], 'a record of the tool names its package');
});

test('ready: a review with no tree recorded is compared by content with the commit HEAD stood on then, not by file times', () => {
  const root = repo();
  write(root, 'a.ts', 'a\n'); write(root, 'b.ts', 'b\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'reviewed');
  const reviewed = git(root, 'rev-parse', 'HEAD');
  const at = Date.now();
  // HEAD moves only after the review: the reflog keeps when (whole seconds, the committer's time), so the second
  // commit is dated a few seconds ahead instead of waiting.
  write(root, 'b.ts', 'b changed\n');
  const ahead = `@${Math.floor(at / 1000) + 5} +0000`;
  execFileSync('git', ['commit', '-q', '-am', 'after'], { cwd: root, stdio: 'ignore', env: { ...process.env, GIT_COMMITTER_DATE: ahead, GIT_AUTHOR_DATE: ahead } });
  const later = new Date(Date.now() + 5000);
  for (const f of ['a.ts', 'b.ts', 'README.md']) fs.utimesSync(path.join(root, f), later, later); // a restart's checkout
  assert.equal(headAt(root, at), reviewed);
  assert.deepEqual([...changedBetween(root, headAt(root, at), workingTree(root))], ['b.ts']);
  assert.equal(headAt(root, 1000), null, 'the reflog does not reach back that far');
});

test('full check: with every change staged, the tree is the index as it is, and a tree git cannot write says why', () => {
  const root = repo();
  write(root, 'a.ts', 'a\n');
  git(root, 'add', 'a.ts');
  assert.equal(unstaged(root), false);
  assert.equal(workingTree(root), git(root, 'write-tree'));
  write(root, 'b.ts', 'b\n');
  assert.equal(unstaged(root), true, 'an untracked file');
  assert.ok(workingTree(root));
  const notRepo = tmp('zf-norepo-');
  assert.equal(workingTree(notRepo), null);
  assert.match(treeError(), /not a git repository/);
});

test('video script: scene mocks answer the page\'s requests in order, the last one again, from files next to the script', () => {
  assert.equal(validateMocks([{ url: '**/models/**', files: ['reply-1.sse', 'reply-2.sse'] }]), null);
  assert.match(validateMocks([{ url: '**/x', files: ['../../.env'] }]), /inside the script's folder/);
  assert.match(validateMocks([{ files: ['a'] }]), /needs "url"/);
  const m = { url: '**/models/**' };
  const bodies = ['event: message_start\ndata: {}\n\n', 'data: {"text":"ok"}\n\n'];
  assert.deepEqual([0, 1, 2].map((n) => mockAnswer(m, bodies, n).body), [bodies[0], bodies[1], bodies[1]]);
  assert.equal(mockAnswer(m, bodies, 0).contentType, 'text/event-stream');
  assert.equal(mockAnswer({ url: 'x', status: 201 }, [{ ok: true }], 0).contentType, 'application/json');
  assert.equal(mockAnswer(m, bodies, 0).headers['access-control-allow-origin'], '*');
  const { script, error } = normalizeScript({ scenes: [{ url: 'http://localhost:4201/form', steps: [{ click: 'button' }], mocks: [{ url: '**/models/**', body: 'data: 1\n\n' }] }] });
  assert.equal(error, undefined);
  assert.equal(script.scenes[0].mocks.length, 1);
});

test('ready: with deliveriesInGit, an ignore line that keeps the evidence out of git is named (the videos stayed on one machine)', async () => {
  const { evidenceIgnored } = await import('../../scripts/delivery/ready.mjs');
  const root = repo();
  const edir = path.join(root, '.zero-friction/deliveries/ai-providers/evidence');
  assert.equal(evidenceIgnored(root, edir), '');
  write(root, '.gitignore', 'tmp\n.zero-friction/deliveries/*/evidence/\n');
  assert.equal(evidenceIgnored(root, edir), '.gitignore:2: .zero-friction/deliveries/*/evidence/');
  assert.equal(evidenceIgnored(root, path.join(tmp('zf-ev-'), 'x')), '', 'paths.evidence outside the repository');
});
