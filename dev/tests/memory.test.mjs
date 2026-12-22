import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repo, write, run, tmp } from './helpers.mjs';
import { encodeProjectPath, entriesOf, addSkillNotes, addAgentsNotes, autoMemoryDir, removeLines, NOTES_START } from '../../scripts/memory/machine-memory.mjs';
import { buildContext } from '../../hooks/session-start.mjs';

test('auto memory folder: the repo path with every non-alphanumeric character as "-", or autoMemoryDirectory', () => {
  assert.equal(encodeProjectPath('/home/a/my.app'), '-home-a-my-app');
  const home = tmp('zf-claude-');
  const root = repo({ version: 1 });
  assert.equal(autoMemoryDir(root, { CLAUDE_CONFIG_DIR: home }), path.join(home, 'projects', encodeProjectPath(root), 'memory'));
  write(root, '.claude/settings.json', JSON.stringify({ autoMemoryDirectory: '/elsewhere/mem' }));
  assert.equal(autoMemoryDir(root, { CLAUDE_CONFIG_DIR: home }), path.resolve('/elsewhere/mem'));
});

test('entries skip front matter, headings, code and index lines', () => {
  const e = entriesOf('---\nname: x\n---\n# Notes\n- [Nx](nx.md) — how nx runs\n- run nx with NX_DAEMON=false\n```\ncode\n```\nPlain paragraph note.\n');
  assert.deepEqual(e.map((x) => [x.text, x.heading]), [['run nx with NX_DAEMON=false', 'Notes'], ['Plain paragraph note.', 'Notes']]);
});

test('notes go under "This project" of a stack skill, or a new section, and into the AGENTS.md notes block once', () => {
  const skill = '---\nname: working-in-nx\n---\n# Nx\n\n## This project\n\n- uses pnpm\n\n## Maintenance\n\n- x\n';
  const out = addSkillNotes(skill, ['NX_DAEMON=false here']);
  assert.match(out, /## This project\n\n- uses pnpm\n- NX_DAEMON=false here\n\n## Maintenance/);
  assert.equal(addSkillNotes(out, ['NX_DAEMON=false here']), out, 'no duplicate');
  assert.match(addSkillNotes('# X\n\nBody\n', ['a']), /## Learned in this project\n\n- a\n$/);
  const agents = addAgentsNotes('# Repo\n\n<!-- zero-friction:start -->\nblock\n<!-- zero-friction:end -->\n', ['never run tsc directly']);
  assert.match(agents, /zero-friction:end -->\n\n<!-- zero-friction:notes:start -->\n## Project notes[\s\S]*- never run tsc directly\n<!-- zero-friction:notes:end -->/);
  const again = addAgentsNotes(agents, ['open a PR per delivery']);
  assert.equal(again.split(NOTES_START).length, 2, 'one block');
  assert.match(again, /- never run tsc directly\n- open a PR per delivery/);
});

test('removeLines removes only lines that still match', () => {
  const r = removeLines('a\nb\nc', [{ line: 2, raw: 'b' }, { line: 3, raw: 'changed' }]);
  assert.equal(r.text, 'a\nc'); assert.equal(r.removed, 1); assert.equal(r.skipped, 1);
});

test('list, promote (dry run, apply, remove with backup) and reviewed, end to end', () => {
  const home = tmp('zf-claude-');
  const root = repo({ version: 1 });
  write(root, '.claude/skills/working-in-nx/SKILL.md', '---\nname: working-in-nx\n---\n# Nx\n\n## This project\n\n- uses pnpm\n');
  const memDir = path.join(home, 'projects', encodeProjectPath(root), 'memory');
  const memFile = write(memDir, 'MEMORY.md', '# Memory\n- run nx with NX_DAEMON=false\n- user likes short answers\n- never run tsc directly\n- old bug in select, fixed\n');
  const env = { CLAUDE_CONFIG_DIR: home, ZF_CONFIG_HOME: tmp('zf-user-'), ZF_WORK_DIR: tmp('zf-work-') };
  const l = run('memory/machine-memory.mjs', { cwd: root, env, args: ['list', '--json'] });
  const notes = l.json.sources.find((s) => s.source === 'claude-auto-memory').files[0].entries;
  assert.equal(notes.length, 4);
  const id = (t) => notes.find((n) => n.text.startsWith(t)).id;
  const plan = write(root, '.zero-friction/memory-plan.json', JSON.stringify({ entries: [
    { id: id('run nx'), to: 'skill:working-in-nx', text: 'Run Nx with NX_DAEMON=false in this repository.' },
    { id: id('user likes'), to: 'keep' },
    { id: id('never run'), to: 'agents', text: 'Never run tsc directly; the build type-checks.' },
    { id: id('old bug'), to: 'drop' },
  ] }));
  const dry = run('memory/machine-memory.mjs', { cwd: root, env, args: ['promote', '--plan', plan, '--remove'] });
  assert.equal(dry.code, 0, dry.stderr); assert.match(dry.stdout, /would write/); assert.match(dry.stdout, /would remove 3 note/);
  assert.ok(!fs.existsSync(path.join(root, 'AGENTS.md')));
  const ap = run('memory/machine-memory.mjs', { cwd: root, env, args: ['promote', '--plan', plan, '--apply', '--remove'] });
  assert.equal(ap.code, 0, ap.stderr);
  assert.match(fs.readFileSync(path.join(root, '.claude/skills/working-in-nx/SKILL.md'), 'utf8'), /- Run Nx with NX_DAEMON=false in this repository\./);
  assert.match(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), /Never run tsc directly/);
  assert.equal(fs.readFileSync(memFile, 'utf8'), '# Memory\n- user likes short answers\n');
  const backup = /backup: (.+)/.exec(ap.stdout)[1];
  assert.match(fs.readFileSync(path.join(backup, 'memory-MEMORY.md'), 'utf8'), /old bug/);

  assert.equal(run('memory/machine-memory.mjs', { cwd: root, env, args: ['reviewed'] }).code, 0);
  const after = run('memory/machine-memory.mjs', { cwd: root, env, args: ['list', '--since-review', '--json'] });
  assert.equal(after.json.sources.length, 0);
});

test('a plan naming a missing skill or a stale id writes nothing', () => {
  const home = tmp('zf-claude-');
  const root = repo({ version: 1 });
  write(path.join(home, 'projects', encodeProjectPath(root), 'memory'), 'MEMORY.md', '- a note\n');
  const env = { CLAUDE_CONFIG_DIR: home };
  const plan = write(root, 'plan.json', JSON.stringify({ entries: [{ id: 'claude-auto-memory:0:1', to: 'skill:missing' }, { id: 'nope:0:1', to: 'drop' }] }));
  const r = run('memory/machine-memory.mjs', { cwd: root, env, args: ['promote', '--plan', plan, '--apply'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /missing\/SKILL\.md does not exist/); assert.match(r.stderr, /no such note/);
});

test('session start points to project notes that live only on this machine', () => {
  const home = tmp('zf-claude-');
  const root = repo({ version: 1 });
  write(path.join(home, 'projects', encodeProjectPath(root), 'memory'), 'MEMORY.md', '- run nx with NX_DAEMON=false\n');
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try { assert.match(buildContext(root), /1 note\(s\) about this project live only on this machine \(claude-auto-memory\)/); }
  finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
});
