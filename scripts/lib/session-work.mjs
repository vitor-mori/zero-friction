// What one Claude Code session did, for the exit gate: the commit it started at, and the files each of its agents
// wrote with the edit tools. On a branch with no recorded start (an issue branch such as DEV-1006, made by hand), the
// gate otherwise counted everything since the merge-base with the default branch, 22 projects that this session never
// touched; and several agents in one checkout each got blocked by the others' files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tryGit } from './run.mjs';
import { readState, writeState, stateFile, stateDir, keyHash, pathKey } from './hookio.mjs';

const RUNNING_FOR_MS = 30 * 60e3; // an agent that wrote nothing for this long is not counted as running
const sid = (s) => s || 'nosession';

const MAX_DIRTY = 5000;

// The working tree as `git status` shows it, in one call: the changed and untracked paths with their modification
// time (null for a deleted one), and a fingerprint of the whole (the status lines and those times). Null outside git.
// Shell work (nx g, a codemod, git apply) writes no edit-tool record, but changes the fingerprint.
export function workingTree(root) {
  const out = tryGit(['status', '--porcelain=v2', '-z', '--untracked-files=all'], root);
  if (out === null) return null;
  const entries = out.split('\0');
  const dirty = {};
  let n = 0;
  for (let i = 0; i < entries.length && n < MAX_DIRTY; i++) {
    const e = entries[i];
    let p = null;
    if (e.startsWith('? ')) p = e.slice(2);
    else if (e.startsWith('1 ')) p = e.split(' ').slice(8).join(' ');
    else if (e.startsWith('2 ')) { p = e.split(' ').slice(9).join(' '); i++; }
    else if (e.startsWith('u ')) p = e.split(' ').slice(10).join(' ');
    if (!p) continue;
    let m = null;
    try { m = fs.statSync(path.join(root, p)).mtimeMs; } catch {}
    dirty[p] = m;
    n++;
  }
  const fp = crypto.createHash('sha1').update(out).update(JSON.stringify(dirty)).digest('hex');
  return { fp, dirty };
}

// Called at session start: keeps the first HEAD this session saw and the working tree then (a resume keeps the record
// of the start).
export function recordSessionStart(root, sessionId) {
  if (!sessionId || readState('session-start', sid(sessionId))) return null;
  const head = tryGit(['rev-parse', 'HEAD'], root);
  if (!head) return null;
  const tree = workingTree(root);
  const rec = { head, root: path.resolve(root), at: new Date().toISOString(), ...(tree ? { tree: tree.fp, dirty: tree.dirty } : {}) };
  writeState('session-start', sid(sessionId), rec);
  return rec;
}

// Of `files` (relative to root), those the session changed: a path that was already changed or untracked at the
// session's start and still has the same modification time (or is still gone) is left out.
export function sinceStart(root, sessionId, files) {
  const rec = readState('session-start', sid(sessionId));
  if (!rec?.dirty || pathKey(rec.root || '') !== pathKey(root)) return files;
  return files.filter((f) => {
    if (!Object.prototype.hasOwnProperty.call(rec.dirty, f)) return true;
    let m = null;
    try { m = fs.statSync(path.join(root, f)).mtimeMs; } catch {}
    return m !== rec.dirty[f];
  });
}

const isAncestor = (root, a, b) => tryGit(['merge-base', '--is-ancestor', a, b], root) !== null;

// The commit the gate counts from: where this session started, when that is on the branch and after `ownBase` (the
// branch's own start); else `ownBase`. Work left uncommitted from before the session still counts, since the diff
// runs against the working tree. A project that keeps one commit per branch amends it: the start commit is then no
// longer on the branch, but its parent is, and diffing from the old commit still gives this session's changes.
export function sessionBase(root, sessionId, ownBase) {
  const rec = readState('session-start', sid(sessionId));
  if (!rec?.head || pathKey(rec.root || '') !== pathKey(root)) return ownBase;
  const onBranch = isAncestor(root, rec.head, 'HEAD');
  const parent = onBranch ? null : tryGit(['rev-parse', '--verify', '--quiet', `${rec.head}^`], root);
  if (!onBranch && !(parent && isAncestor(root, parent, 'HEAD'))) return ownBase;
  if (ownBase && !isAncestor(root, ownBase, onBranch ? rec.head : parent)) return ownBase;
  return rec.head;
}

// Parallel agents of one session (implementers of one wave) and parallel edit calls of one agent write these records at
// the same moment, so nothing here reads, changes and writes back a shared file: each agent has a file of its own,
// found by listing the folder, and the files an agent wrote are lines appended to its own list.
const writesFile = (sessionId, who) => stateFile('writes', `${sid(sessionId)}-${who}`, '.jsonl');
const agentsPrefix = (sessionId) => `agents-${keyHash(sid(sessionId))}`;

// Called after each edit tool call: the absolute files an agent ("main" for the session itself) wrote. Kept as
// pathKey, so C:\Dev and c:\dev count as one file on Windows.
export function recordWrite(sessionId, agentId, files) {
  const who = agentId || 'main';
  const lines = files.map((f) => JSON.stringify(pathKey(f))).join('\n');
  if (lines) { try { fs.appendFileSync(writesFile(sessionId, who), `${lines}\n`); } catch {} }
  if (agentId) writeState(agentsPrefix(sessionId), agentId, { agent: agentId, running: true, at: Date.now() });
}

// The files an agent wrote, as pathKey values (compare with pathKey).
export function agentWrites(sessionId, agentId) {
  let text = '';
  try { text = fs.readFileSync(writesFile(sessionId, agentId || 'main'), 'utf8'); } catch {}
  const out = new Set();
  for (const line of text.split('\n')) { if (!line) continue; try { out.add(JSON.parse(line)); } catch {} }
  return out;
}

// Every file the session and all of its agents wrote, running or not, as pathKey values.
export function sessionWrites(sessionId) {
  const out = new Set(agentWrites(sessionId, 'main'));
  const prefix = `${agentsPrefix(sessionId)}-`;
  let names = [];
  try { names = fs.readdirSync(stateDir()).filter((f) => f.startsWith(prefix) && f.endsWith('.json')); } catch {}
  for (const f of names) {
    let a;
    try { a = JSON.parse(fs.readFileSync(path.join(stateDir(), f), 'utf8')); } catch { continue; }
    if (a?.agent) for (const w of agentWrites(sessionId, a.agent)) out.add(w);
  }
  return out;
}

export function markAgentStopped(sessionId, agentId) {
  if (!agentId) return;
  const rec = readState(agentsPrefix(sessionId), agentId);
  if (!rec) return;
  writeState(agentsPrefix(sessionId), agentId, { ...rec, running: false });
}

// The files written by this session's agents that are still running: [{ agent, files: Set }].
export function runningAgentWrites(sessionId, now = Date.now()) {
  const prefix = `${agentsPrefix(sessionId)}-`;
  let names = [];
  try { names = fs.readdirSync(stateDir()).filter((f) => f.startsWith(prefix) && f.endsWith('.json')); } catch {}
  const out = [];
  for (const f of names) {
    let a;
    try { a = JSON.parse(fs.readFileSync(path.join(stateDir(), f), 'utf8')); } catch { continue; }
    if (a?.agent && a.running && now - a.at < RUNNING_FOR_MS) out.push({ agent: a.agent, files: agentWrites(sessionId, a.agent) });
  }
  return out;
}
