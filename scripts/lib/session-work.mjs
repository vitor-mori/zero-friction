// What one Claude Code session did, for the exit gate: the commit it started at, and the files each of its agents
// wrote with the edit tools. On a branch with no recorded start (an issue branch such as DEV-1006, made by hand), the
// gate otherwise counted everything since the merge-base with the default branch, 22 projects that this session never
// touched; and several agents in one checkout each got blocked by the others' files.
import path from 'node:path';
import { tryGit } from './run.mjs';
import { readState, writeState } from './hookio.mjs';

const RUNNING_FOR_MS = 30 * 60e3; // an agent that wrote nothing for this long is not counted as running
const sid = (s) => s || 'nosession';

// Called at session start: keeps the first HEAD this session saw (a resume keeps the record of the start).
export function recordSessionStart(root, sessionId) {
  if (!sessionId || readState('session-start', sid(sessionId))) return null;
  const head = tryGit(['rev-parse', 'HEAD'], root);
  if (!head) return null;
  const rec = { head, root: path.resolve(root), at: new Date().toISOString() };
  writeState('session-start', sid(sessionId), rec);
  return rec;
}

const isAncestor = (root, a, b) => tryGit(['merge-base', '--is-ancestor', a, b], root) !== null;

// The commit the gate counts from: where this session started, when that is on the branch and after `ownBase` (the
// branch's own start); else `ownBase`. Work left uncommitted from before the session still counts, since the diff
// runs against the working tree. A project that keeps one commit per branch amends it: the start commit is then no
// longer on the branch, but its parent is, and diffing from the old commit still gives this session's changes.
export function sessionBase(root, sessionId, ownBase) {
  const rec = readState('session-start', sid(sessionId));
  if (!rec?.head || path.resolve(rec.root || '') !== path.resolve(root)) return ownBase;
  const onBranch = isAncestor(root, rec.head, 'HEAD');
  const parent = onBranch ? null : tryGit(['rev-parse', '--verify', '--quiet', `${rec.head}^`], root);
  if (!onBranch && !(parent && isAncestor(root, parent, 'HEAD'))) return ownBase;
  if (ownBase && !isAncestor(root, ownBase, onBranch ? rec.head : parent)) return ownBase;
  return rec.head;
}

// Called after each edit tool call: the absolute files an agent ("main" for the session itself) wrote.
export function recordWrite(sessionId, agentId, files) {
  const who = agentId || 'main';
  const list = new Set(readState('writes', `${sid(sessionId)}-${who}`, []));
  for (const f of files) list.add(path.resolve(f));
  writeState('writes', `${sid(sessionId)}-${who}`, [...list]);
  if (agentId) {
    const agents = readState('agents', sid(sessionId), {});
    agents[agentId] = { running: true, at: Date.now() };
    writeState('agents', sid(sessionId), agents);
  }
}

export function agentWrites(sessionId, agentId) {
  return new Set(readState('writes', `${sid(sessionId)}-${agentId || 'main'}`, []));
}

export function markAgentStopped(sessionId, agentId) {
  if (!agentId) return;
  const agents = readState('agents', sid(sessionId), {});
  if (!agents[agentId]) return;
  agents[agentId] = { ...agents[agentId], running: false };
  writeState('agents', sid(sessionId), agents);
}

// The files written by this session's agents that are still running: [{ agent, files: Set }].
export function runningAgentWrites(sessionId, now = Date.now()) {
  const agents = readState('agents', sid(sessionId), {});
  return Object.entries(agents).filter(([, a]) => a.running && now - a.at < RUNNING_FOR_MS)
    .map(([agent]) => ({ agent, files: agentWrites(sessionId, agent) }));
}
