import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, git, tmp } from './helpers.mjs';
import { siblingWork, describeSiblings } from '../../scripts/lib/sibling-work.mjs';
import { recordStart } from '../../scripts/lib/branch-start.mjs';
import { installStackSkills, MARKER } from '../../scripts/setup/install-stack-skills.mjs';

const CFG = { gitHost: { baseBranch: 'main', kind: 'none', mode: 'branch-only' }, commands: { affectedChecks: [], formatFile: {}, lintFile: {} } };

// main, an issue branch DEV-1006 on top of it, and two worktrees started from DEV-1006 (as wt.mjs records them).
function issueRepo() {
  const root = repo(CFG);
  write(root, 'nx.json', '{}\n');
  write(root, 'tools/export/tsconfig.json', '{ "references": [] }\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'workspace');
  git(root, 'checkout', '-q', '-b', 'DEV-1006');
  write(root, 'libs/chat/index.ts', 'export const chat = 1;\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'chat');
  git(root, 'checkout', '-q', 'main');
  const wts = tmp('zf-wts-');
  const add = (name) => {
    const wt = path.join(wts, name);
    git(root, 'worktree', 'add', '-q', '-b', name, wt, 'DEV-1006');
    recordStart(root, name, 'DEV-1006');
    return wt;
  };
  return { root, a: add('DEV-1006-hadrons'), b: add('DEV-1006-elements') };
}

test('siblings: two worktrees from the same issue branch see each other and the files both change, staged ones included', () => {
  const { a, b } = issueRepo();
  write(a, 'nx.json', '{ "targetDefaults": { "@nx/angular:library": {} } }\n');
  write(a, 'libs/hadrons/project.json', '{}\n');
  git(a, 'add', '-A');
  write(b, 'nx.json', '{ "targetDefaults": { "@angular/build:library": {} } }\n');
  write(b, 'tools/export/tsconfig.json', '{}\n');
  git(b, 'add', '-A');

  const fromB = siblingWork(b, CFG);
  assert.equal(fromB.base, 'DEV-1006');
  assert.equal(fromB.rows.length, 1);
  assert.equal(fromB.rows[0].branch, 'DEV-1006-hadrons');
  assert.deepEqual(fromB.rows[0].files.sort(), ['libs/hadrons/project.json', 'nx.json']);
  assert.deepEqual(fromB.rows[0].shared, ['nx.json']);
  assert.ok(!fromB.rows[0].files.includes('libs/chat/index.ts'), 'the base branch\'s own commit is not the sibling\'s work');
  assert.match(describeSiblings(fromB)[0], /DEV-1006-hadrons .*also changed here: nx\.json/);

  const out = run('delivery/status.mjs', { cwd: b }).stdout;
  assert.match(out, /Other work on DEV-1006/);
  assert.match(out, /DEV-1006-hadrons[^\n]*also changed here: nx\.json/);
  const json = JSON.parse(run('delivery/status.mjs', { cwd: b, args: ['--siblings', '--json'] }).stdout);
  assert.equal(json.rows[0].branch, 'DEV-1006-hadrons');
});

test('siblings: a worktree on another base, or one with no changes, is not listed', () => {
  const { root, a, b } = issueRepo();
  const other = path.join(tmp('zf-wts-'), 'feat-x');
  git(root, 'worktree', 'add', '-q', '-b', 'feat-x', other, 'main');
  recordStart(root, 'feat-x', 'main');
  write(other, 'nx.json', '{ "x": 1 }\n');
  assert.deepEqual(siblingWork(b, CFG).rows, [], 'hadrons has no changes and feat-x starts from main');
  write(a, 'libs/hadrons/a.ts', 'x\n');
  assert.deepEqual(siblingWork(b, CFG).rows.map((r) => r.branch), ['DEV-1006-hadrons']);
});

test('siblings: the base branch\'s own checkout counts only what changed after this checkout started from it', () => {
  const { root, b } = issueRepo();
  const base = path.join(tmp('zf-wts-'), 'DEV-1006');
  git(root, 'worktree', 'add', '-q', base, 'DEV-1006');
  assert.deepEqual(siblingWork(b, CFG).rows, [], 'its own commit on top of main is the base, not sibling work');
  write(base, 'apps/playground-e2e/form-chat.spec.ts', 'x\n');
  git(base, 'add', '-A');
  assert.deepEqual(siblingWork(b, CFG).rows.map((r) => [r.branch, r.files]), [['DEV-1006', ['apps/playground-e2e/form-chat.spec.ts']]]);
});

test('session start names the sibling work and its files', () => {
  const { a, b } = issueRepo();
  write(a, 'nx.json', '{ "a": 1 }\n');
  const ctx = run('hooks/session-start.mjs', { input: { cwd: b, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Other work on DEV-1006[\s\S]*DEV-1006-hadrons[^\n]*nx\.json/);
  assert.match(ctx, /one owner/);
});

test('an outdated stack skill copy is named at session start and by config.mjs for', () => {
  const root = repo({ ...CFG, stackSkills: { '**/project.json': ['working-in-nx'] } });
  installStackSkills(root, ['working-in-nx'], { fill: { 'working-in-nx': 'Stack: Nx 24.1.' } });
  const marker = path.join(root, '.claude', 'skills', 'working-in-nx', MARKER);
  const m = JSON.parse(fs.readFileSync(marker, 'utf8'));
  fs.writeFileSync(marker, JSON.stringify({ ...m, hash: 'older' }));
  write(root, 'libs/ui/project.json', '{}\n');
  const ctx = run('hooks/session-start.mjs', { input: { cwd: root, hook_event_name: 'SessionStart' } }).json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /Stack skills older than this plugin's packs: working-in-nx/);
  assert.match(ctx, /installed packages/);
  const r = JSON.parse(run('config/config.mjs', { cwd: root, args: ['for', 'libs/ui/project.json'] }).stdout);
  assert.equal(r.outdatedSkills[0].skill, 'working-in-nx');
  assert.match(r.outdatedSkills[0].pluginCopy, /stacks[\\/]working-in-nx[\\/]SKILL\.md$/);
  fs.writeFileSync(marker, JSON.stringify(m));
  const fresh = JSON.parse(run('config/config.mjs', { cwd: root, args: ['for', 'libs/ui/project.json'] }).stdout);
  assert.equal(fresh.outdatedSkills, undefined);
});
