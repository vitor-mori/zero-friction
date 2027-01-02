// Findings from real sessions on 2027-01-01: in WSL under systemd the agent's own `nx` opened empty VS Code windows
// (no WSL_DISTRO_NAME in its shell), outdated stack skills waited for a yes nobody needed to give, and fresh clones
// and cloud sessions never got the commit-msg hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { exportWslDistro, refreshStackSkills, restorable, installCommitHook, hooksManager } from '../../hooks/session-start.mjs';
import { installStackSkills, MARKER, writtenHash, asWritten } from '../../scripts/setup/install-stack-skills.mjs';

test('session start: in WSL with no WSL_DISTRO_NAME, the distro name goes to the env file once; elsewhere nothing', () => {
  const file = path.join(tmp('zf-env-'), 'env.sh');
  fs.writeFileSync(file, "export ZF_OPTIONS_FILE='/x'");
  assert.equal(exportWslDistro({ WSL_DISTRO_NAME: '' }, file, { wsl: true, distro: () => 'zero' }), 'zero');
  assert.equal(exportWslDistro({}, file, { wsl: true, distro: () => 'zero' }), 'zero', 'a resume writes nothing twice');
  assert.equal(fs.readFileSync(file, 'utf8'), "export ZF_OPTIONS_FILE='/x'\nexport WSL_DISTRO_NAME='zero'\n");
  assert.equal(exportWslDistro({ WSL_DISTRO_NAME: 'zero' }, file, { wsl: true, distro: () => 'zero' }), '', 'WSL already set it');
  assert.equal(exportWslDistro({}, file, { wsl: false, distro: () => 'zero' }), '', 'not WSL');
  assert.equal(exportWslDistro({}, file, { wsl: true, distro: () => '' }), '', 'name unknown');
  assert.equal(exportWslDistro({}, file, { wsl: true, distro: () => "a'b" }), '', 'a name that could break the file');
  assert.equal(exportWslDistro({}, undefined, { wsl: true, distro: () => 'zero' }), '', 'no env file');
  assert.equal((fs.readFileSync(file, 'utf8').match(/WSL_DISTRO_NAME/g) || []).length, 1);
});

// A skill an older plugin wrote: its generic text differs from the pack now, and the marker records that text as the
// plugin's own (the project never edited it), as an older pack would have left it.
const outdated = (root) => {
  installStackSkills(root, ['working-in-nx'], { fill: { 'working-in-nx': 'Stack: Nx 24.1 here.' } });
  const dir = path.join(root, '.claude', 'skills', 'working-in-nx');
  fs.appendFileSync(path.join(dir, 'SKILL.md'), '\nold generic text\n');
  const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ ...m, hash: 'older', written: { files: m.written.files, hash: writtenHash(dir, m.written.files) } }));
  write(root, '.claude/skills/working-in-nx/notes.md', 'our own notes\n');
};

test('session start: an outdated stack skill that git can bring back is updated without asking, "This project" kept', () => {
  const root = repo({ commands: {} });
  outdated(root);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'skills');
  assert.equal(restorable(root, '.claude/skills/working-in-nx'), true);
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Updated stack skill\(s\) working-in-nx to this plugin's packs/);
  assert.match(ctx, /git checkout -- \.claude\/skills\/working-in-nx/);
  assert.doesNotMatch(ctx, /offer once/i);
  const md = fs.readFileSync(path.join(root, '.claude', 'skills', 'working-in-nx', 'SKILL.md'), 'utf8');
  assert.match(md, /Stack: Nx 24\.1 here\./, '"This project" kept');
  assert.doesNotMatch(md, /old generic text/);
  assert.equal(fs.readFileSync(path.join(root, '.claude', 'skills', 'working-in-nx', 'notes.md'), 'utf8'), 'our own notes\n');
  git(root, 'checkout', '--', '.claude/skills/working-in-nx');
  assert.match(fs.readFileSync(path.join(root, '.claude', 'skills', 'working-in-nx', 'SKILL.md'), 'utf8'), /old generic text/, 'git brings it back');
});

test('session start: an outdated stack skill git could not bring back (uncommitted, or changed since) is only offered', () => {
  const root = repo({ commands: {} });
  outdated(root);
  assert.equal(restorable(root, '.claude/skills/working-in-nx'), false, 'not committed');
  const r = refreshStackSkills(root, { config: {} });
  assert.deepEqual([r.updated.length, r.left.map((o) => o.skill)], [0, ['working-in-nx']]);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'skills');
  fs.appendFileSync(path.join(root, '.claude', 'skills', 'working-in-nx', 'SKILL.md'), '\nmine\n');
  assert.equal(restorable(root, '.claude/skills/working-in-nx'), false, 'changed since the commit');
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Stack skills older than this plugin's packs: working-in-nx[\s\S]*not updated because[\s\S]*git could not bring them back[\s\S]*offer once/);
  assert.match(fs.readFileSync(path.join(root, '.claude', 'skills', 'working-in-nx', 'SKILL.md'), 'utf8'), /mine/);
});

test('session start: the commit-msg hook goes in with Conventional Commits and no hooks of the project, once', () => {
  const root = repo({ commands: {}, commits: { convention: 'conventional' } });
  const hook = path.join(root, '.git', 'hooks', 'commit-msg');
  const first = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(first, /Installed the commit-msg hook/);
  assert.match(fs.readFileSync(hook, 'utf8'), /zero-friction commit-msg/);
  const again = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.doesNotMatch(again, /Installed the commit-msg hook/, 'reported once');
  const rejected = (() => { try { git(root, 'commit', '-q', '--allow-empty', '-m', 'not conventional'); return false; } catch { return true; } })();
  assert.equal(rejected, true, 'the hook checks the message');
});

test('session start: no commit-msg hook with another convention, a hooks manager, core.hooksPath or a hook of the project', () => {
  const none = repo({ commands: {}, commits: { convention: 'none' } });
  assert.equal(installCommitHook(none, { commits: { convention: 'none' } }), '');
  const husky = repo({ commands: {}, commits: { convention: 'conventional' } });
  write(husky, '.husky/pre-commit', 'npm test\n');
  assert.equal(hooksManager(husky), 'husky');
  const pkg = repo({ commands: {} });
  write(pkg, 'package.json', JSON.stringify({ devDependencies: { lefthook: '1' } }));
  assert.equal(hooksManager(pkg), 'lefthook');
  const conv = () => 'conventional';
  assert.equal(installCommitHook(husky, {}, { convention: conv }), '');
  const custom = repo({ commands: {} });
  git(custom, 'config', 'core.hooksPath', '.githooks');
  assert.equal(installCommitHook(custom, {}, { convention: conv }), '');
  const own = repo({ commands: {} });
  write(own, '.git/hooks/commit-msg', '#!/bin/sh\nexit 0\n');
  assert.equal(installCommitHook(own, {}, { convention: conv }), '');
  assert.equal(fs.readFileSync(path.join(own, '.git/hooks/commit-msg'), 'utf8'), '#!/bin/sh\nexit 0\n');
  assert.ok(!fs.existsSync(path.join(husky, '.git/hooks/commit-msg')));
});

test('session start: a committed project edit of the generic part, or a marker with no record of it, is only offered', () => {
  const root = repo({ commands: {} });
  outdated(root);
  const dir = path.join(root, '.claude', 'skills', 'working-in-nx');
  assert.equal(asWritten(dir), true);
  fs.appendFileSync(path.join(dir, 'SKILL.md'), '\nour rule for the generic part\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'skills');
  assert.equal(asWritten(dir), false, 'the project changed it');
  assert.equal(restorable(root, '.claude/skills/working-in-nx'), true, 'clean and tracked, which alone is not enough');
  const r = refreshStackSkills(root, { config: {} });
  assert.deepEqual([r.updated.length, r.left.map((o) => o.skill)], [0, ['working-in-nx']]);
  assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /our rule for the generic part/, 'not overwritten');
  const m = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
  delete m.written;
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify(m));
  assert.equal(asWritten(dir), null, 'an older marker');
  assert.equal(refreshStackSkills(root, { config: {} }).updated.length, 0);
});

test('session start: in a linked worktree no stack skill is updated; the offer points to the main checkout', () => {
  const root = repo({ commands: {} });
  outdated(root);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'skills');
  const wt = path.join(tmp('zf-wt-'), 'DEV-1');
  git(root, 'worktree', 'add', '-q', '-b', 'DEV-1', wt);
  const r = refreshStackSkills(wt, { config: {} });
  assert.deepEqual([r.updated.length, r.left.map((o) => o.skill), r.worktree], [0, ['working-in-nx'], true]);
  assert.equal(git(wt, 'status', '--porcelain'), '', 'the worktree stays clean');
  assert.equal(refreshStackSkills(root, { config: {} }).updated.length, 1, 'the main checkout updates it');
});
