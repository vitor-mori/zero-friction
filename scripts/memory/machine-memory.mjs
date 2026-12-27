#!/usr/bin/env node
// Finds what agents saved about this project in memory that stays on this machine, and moves the notes the
// person approves into the project, where every machine and every agent reads them.
//
//   machine-memory.mjs list [--json] [--entries] [--since-review]
//       Read-only. Sources: Claude Code auto memory for this repository (~/.claude/projects/<repo>/memory, or
//       autoMemoryDirectory), CLAUDE.local.md, subagent memory with local or user scope, and the global files of
//       other agents (~/.claude/CLAUDE.md, ~/.gemini/GEMINI.md, Codex memories) that may hold project facts.
//   machine-memory.mjs promote --plan <file.json> [--apply] [--remove]
//       Plan: { "entries": [ { "id": "<id from list>", "to": "skill:<name>" | "agents" | "keep" | "drop", "text": "<rewritten note>" } ] }
//       skill:<name> adds the note under "## This project" (or "## Learned in this project") of .claude/skills/<name>/SKILL.md,
//       and of .agents/skills/<name>/SKILL.md when the project has that copy; agents adds it to the notes block of AGENTS.md.
//       Without --apply it prints what would change. --remove also deletes the promoted and dropped notes from the
//       machine files, after copying each file to the backup folder it prints.
//   machine-memory.mjs reviewed      records that the notes were reviewed now, so SessionStart stops pointing to them.
// Exit codes: 0 done, 1 bad plan or missing target, 2 usage.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, isMain } from '../lib/args.mjs';
import { findProjectRoot, gitRoot, userConfigDir } from '../lib/config.mjs';
import { readJsonOr as readJson } from '../lib/files.mjs';

export const NOTES_START = '<!-- zero-friction:notes:start -->';
export const NOTES_END = '<!-- zero-friction:notes:end -->';

export const claudeHome = (env = process.env) => (env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), '.claude'));

// Claude Code names a project's folder under ~/.claude/projects after its path, with every character that is not a
// letter or digit turned into "-" (/home/a/my.app -> -home-a-my-app, C:\Dev\app -> C--Dev-app).
export const encodeProjectPath = (p) => path.resolve(p).replace(/[^a-zA-Z0-9]/g, '-');

const expandHome = (p) => (p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

// The auto memory folder: autoMemoryDirectory from the settings (local, project, user), else the one Claude Code
// derives from the git root, so worktrees and subfolders share it. Found case-insensitively for Windows drive letters.
export function autoMemoryDir(root, env = process.env) {
  const home = claudeHome(env);
  for (const f of [path.join(root, '.claude', 'settings.local.json'), path.join(root, '.claude', 'settings.json'), path.join(home, 'settings.json')]) {
    const dir = readJson(f)?.autoMemoryDirectory;
    if (typeof dir === 'string' && dir) return path.resolve(expandHome(dir));
  }
  const base = gitRoot(root) || root;
  const projects = path.join(home, 'projects');
  const want = encodeProjectPath(base);
  let name = want;
  if (fs.existsSync(projects)) name = fs.readdirSync(projects).find((d) => d.toLowerCase() === want.toLowerCase()) || want;
  return path.join(projects, name, 'memory');
}

const mdFiles = (dir) => {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...mdFiles(p));
    else if (/\.(md|txt|jsonl?)$/i.test(e.name)) out.push(p);
  }
  return out;
};

// Every place a note about this project may sit outside the repository (or in an ignored file inside it).
// scope "project": written for this project only; "global": read in every project, listed so the person can pick
// the lines that belong to this one.
export function sources(root, env = process.env) {
  const home = claudeHome(env);
  const codexHome = env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(os.homedir(), '.codex');
  const list = [
    { source: 'claude-auto-memory', scope: 'project', files: mdFiles(autoMemoryDir(root, env)) },
    { source: 'claude-local', scope: 'project', files: [path.join(root, 'CLAUDE.local.md')].filter((f) => fs.existsSync(f)) },
    { source: 'claude-agent-memory-local', scope: 'project', files: mdFiles(path.join(root, '.claude', 'agent-memory-local')) },
    { source: 'claude-agent-memory-user', scope: 'global', files: mdFiles(path.join(home, 'agent-memory')) },
    { source: 'claude-user', scope: 'global', files: [path.join(home, 'CLAUDE.md')].filter((f) => fs.existsSync(f)) },
    { source: 'gemini-user', scope: 'global', files: [path.join(os.homedir(), '.gemini', 'GEMINI.md')].filter((f) => fs.existsSync(f)) },
    { source: 'codex-memories', scope: 'global', files: [...mdFiles(path.join(codexHome, 'memories_v2')), ...mdFiles(path.join(codexHome, 'memories'))] },
  ];
  return list.filter((s) => s.files.length);
}

// Notes of a Markdown memory file: list items and paragraphs, with the heading they sit under. Front matter,
// headings, code fences and index lines that only link to another memory file are skipped.
export function entriesOf(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let heading = '';
  let i = 0;
  if (lines[0] === '---') { i = lines.indexOf('---', 1) + 1 || lines.length; }
  let fence = false;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) { fence = !fence; continue; }
    if (fence || !l.trim()) continue;
    const h = /^#{1,6}\s+(.*)$/.exec(l);
    if (h) { heading = h[1].trim(); continue; }
    const item = /^\s*(?:[-*+]|\d+\.)\s+(.*)$/.exec(l);
    const text = (item ? item[1] : l).trim();
    if (/^\[[^\]]+\]\([^)]+\.md\)\s*(?:[—–:-].*)?$/.test(text)) continue;
    out.push({ line: i + 1, raw: l, text, heading });
  }
  return out;
}

const reviewFile = (env) => path.join(userConfigDir(env), 'memory-review.json');
// Where `promote --remove` copies each machine file before it changes it, one folder per run.
export const memoryBackupDir = (env = process.env, now = new Date()) => path.join(userConfigDir(env), 'memory-backup', now.toISOString().replace(/[:.]/g, '-'));

export function lastReview(root, env = process.env) {
  const t = readJson(reviewFile(env))?.[path.resolve(root)];
  return t ? Date.parse(t) : 0;
}

export function markReviewed(root, env = process.env, now = new Date()) {
  const f = reviewFile(env);
  const data = readJson(f) || {};
  data[path.resolve(root)] = now.toISOString();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + '\n');
}

// Everything found, with an id per note: <source>:<file index>:<line>.
export function collect(root, env = process.env, { sinceReview = false } = {}) {
  const since = sinceReview ? lastReview(root, env) : 0;
  return sources(root, env).map((s) => ({
    ...s,
    files: s.files.map((file, fi) => {
      const mtime = fs.statSync(file).mtimeMs;
      const entries = /\.jsonl?$/i.test(file) ? [] : entriesOf(fs.readFileSync(file, 'utf8')).map((e) => ({ id: `${s.source}:${fi}:${e.line}`, ...e }));
      return { file, mtime, changedSinceReview: mtime > since, entries };
    }).filter((f) => !sinceReview || f.changedSinceReview),
  })).filter((s) => s.files.length);
}

// Short count for SessionStart: notes written for this project only, changed since the last review.
export function pendingSummary(root, env = process.env) {
  const found = collect(root, env, { sinceReview: true }).filter((s) => s.scope === 'project');
  const notes = found.reduce((n, s) => n + s.files.reduce((m, f) => m + f.entries.length, 0), 0);
  return notes ? { notes, sources: found.map((s) => s.source) } : null;
}

// Adds lines under a heading, creating it at the end when missing; a line already present is not added twice.
export function addUnder(md, heading, notes) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const fresh = notes.map((n) => `- ${n.trim()}`).filter((n) => !lines.includes(n));
  if (!fresh.length) return md;
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start < 0) return `${String(md).replace(/\s*$/, '')}\n\n${heading}\n\n${fresh.join('\n')}\n`;
  let end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  if (end < 0) end = lines.length;
  while (end > start + 1 && !lines[end - 1].trim()) end--;
  const gap = end === start + 1 || !/^\s*[-*+]\s/.test(lines[end - 1]) ? [''] : [];
  const rest = lines.slice(end);
  return [...lines.slice(0, end), ...gap, ...fresh, ...(rest.length && rest[0].trim() ? [''] : []), ...rest].join('\n').replace(/\n*$/, '\n');
}

export function addSkillNotes(md, notes) {
  const heading = /^## This project\s*$/m.test(md) ? '## This project' : '## Learned in this project';
  return addUnder(md, heading, notes);
}

export function addAgentsNotes(md, notes) {
  const text = String(md || '');
  const s = text.indexOf(NOTES_START);
  const e = text.indexOf(NOTES_END);
  if (s >= 0 && e < s) throw new Error('AGENTS.md has a notes start marker without an end marker after it');
  const body = s >= 0 ? text.slice(s + NOTES_START.length, e) : '\n## Project notes\n\nLearned while working on this project; every agent reads them.\n';
  const block = `${NOTES_START}${addUnder(body.replace(/^\n/, ''), '## Project notes', notes).replace(/^/, '\n')}${NOTES_END}`;
  return s >= 0 ? text.slice(0, s) + block + text.slice(e + NOTES_END.length) : `${text.replace(/\s*$/, '')}${text.trim() ? '\n\n' : ''}${block}\n`;
}

// Applies a plan. Returns { writes: [{ file, before, after }], removals: [{ file, lines }], errors }.
export function planChanges(root, plan, found) {
  const byId = new Map(found.flatMap((s) => s.files.flatMap((f) => f.entries.map((e) => [e.id, { ...e, file: f.file }]))));
  const errors = [];
  const toSkill = new Map();
  const toAgents = [];
  const removals = new Map();
  for (const item of plan.entries || []) {
    const e = byId.get(item.id);
    if (!e) { errors.push(`${item.id}: no such note (run list again; the files may have changed)`); continue; }
    const to = String(item.to || '');
    const text = String(item.text || e.text).trim();
    if (to.startsWith('skill:')) {
      const name = to.slice(6);
      if (!/^[a-z0-9-]+$/.test(name)) { errors.push(`${item.id}: bad skill name ${name}`); continue; }
      if (!fs.existsSync(path.join(root, '.claude', 'skills', name, 'SKILL.md'))) { errors.push(`${item.id}: .claude/skills/${name}/SKILL.md does not exist; write a new skill with install-stack-skills.mjs --drafts first`); continue; }
      toSkill.set(name, [...(toSkill.get(name) || []), text]);
    } else if (to === 'agents') toAgents.push(text);
    else if (to !== 'keep' && to !== 'drop') { errors.push(`${item.id}: "to" must be skill:<name>, agents, keep or drop`); continue; }
    if (to !== 'keep') removals.set(e.file, [...(removals.get(e.file) || []), e]);
  }
  const writes = [];
  for (const [name, notes] of toSkill) {
    for (const base of ['.claude', '.agents']) {
      const file = path.join(root, base, 'skills', name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const before = fs.readFileSync(file, 'utf8');
      writes.push({ file, before, after: addSkillNotes(before, notes) });
    }
  }
  if (toAgents.length) {
    const file = path.join(root, 'AGENTS.md');
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    try { writes.push({ file, before, after: addAgentsNotes(before, toAgents) }); } catch (err) { errors.push(err.message); }
  }
  return { writes: writes.filter((w) => w.before !== w.after), removals: [...removals].map(([file, lines]) => ({ file, lines })), errors };
}

export function removeLines(text, entries) {
  const lines = String(text).split('\n');
  const drop = new Set(entries.filter((e) => lines[e.line - 1] === e.raw).map((e) => e.line - 1));
  return { text: lines.filter((_, i) => !drop.has(i)).join('\n'), removed: drop.size, skipped: entries.length - drop.size };
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmpFile = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, content);
  fs.renameSync(tmpFile, file);
}

if (isMain(import.meta.url)) {
  const { _, flags } = parseArgs(process.argv.slice(2), ['json', 'entries', 'since-review', 'apply', 'remove']);
  const root = findProjectRoot(flags.root || process.cwd());
  const cmd = _[0];
  if (cmd === 'list') {
    const found = collect(root, process.env, { sinceReview: !!flags['since-review'] });
    if (flags.json) { console.log(JSON.stringify({ root, autoMemoryDir: autoMemoryDir(root), sources: found }, null, 2)); process.exit(0); }
    if (!found.length) { console.log(`No machine memory found for ${root}.`); process.exit(0); }
    for (const s of found) {
      console.log(`${s.source} (${s.scope === 'project' ? 'this project only' : 'every project: pick the lines about this one'})`);
      for (const f of s.files) {
        console.log(`  ${f.file}  ${f.entries.length} note(s)${f.changedSinceReview ? '' : ', unchanged since the last review'}`);
        if (flags.entries) for (const e of f.entries) console.log(`    [${e.id}]${e.heading ? ` (${e.heading})` : ''} ${e.text}`);
      }
    }
  } else if (cmd === 'promote') {
    if (!flags.plan) { console.error('Usage: machine-memory.mjs promote --plan <file.json> [--apply] [--remove]'); process.exit(2); }
    let plan;
    try { plan = JSON.parse(fs.readFileSync(flags.plan, 'utf8')); } catch (e) { console.error(`Bad plan: ${e.message}`); process.exit(1); }
    const { writes, removals, errors } = planChanges(root, plan, collect(root));
    for (const e of errors) console.error(`error: ${e}`);
    if (errors.length) process.exit(1);
    // The project files first: a note leaves the machine only once it is in the project.
    for (const w of writes) {
      if (flags.apply) writeAtomic(w.file, w.after);
      console.log(`${flags.apply ? 'wrote' : 'would write'} ${path.relative(root, w.file) || w.file}`);
    }
    if (flags.remove) {
      // In the person's zero-friction folder (lib/config.mjs userConfigDir), which outlives a temp-folder cleanup.
      const backup = memoryBackupDir();
      for (const r of removals) {
        const { text, removed, skipped } = removeLines(fs.readFileSync(r.file, 'utf8'), r.lines);
        if (flags.apply) {
          fs.mkdirSync(backup, { recursive: true });
          fs.copyFileSync(r.file, path.join(backup, `${path.basename(path.dirname(r.file))}-${path.basename(r.file)}`));
          writeAtomic(r.file, text);
        }
        console.log(`${flags.apply ? 'removed' : 'would remove'} ${removed} note(s) from ${r.file}${skipped ? ` (${skipped} changed since list, left in place)` : ''}`);
      }
      if (flags.apply && removals.length) console.log(`backup: ${backup}`);
    }
    if (!flags.apply) console.log('Dry run: nothing written. Add --apply after the person agrees.');
  } else if (cmd === 'reviewed') {
    markReviewed(root);
    console.log(`Marked machine memory of ${root} as reviewed.`);
  } else { console.error('Usage: machine-memory.mjs list [--json] [--entries] [--since-review] | promote --plan <file> [--apply] [--remove] | reviewed'); process.exit(2); }
}
