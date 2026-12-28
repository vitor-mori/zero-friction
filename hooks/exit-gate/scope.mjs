// What the exit gate answers for: the files of this session or agent, whether a run-delivery workflow still runs, and
// the tree an implementer's report passed on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentName, readState, pathKey } from '../../scripts/lib/hookio.mjs';
import { tryGit } from '../../scripts/lib/run.mjs';
import { agentWrites, markAgentStopped, runningAgentWrites } from '../../scripts/lib/session-work.mjs';
import { linkedWorktreeOf } from '../../scripts/lib/worktree-paths.mjs';

// The main session stopping while a run-delivery workflow is still running (Stop input's background_tasks, Claude
// Code 2.1.145 and later).
export function runningDelivery(tasks) {
  return Array.isArray(tasks) && tasks.some((t) => t && t.type === 'workflow' && /run-delivery/.test(`${t.name || ''} ${t.description || ''}`) && !/^(completed|done|failed|killed|stopped|cancell?ed)$/i.test(t.status || ''));
}

// The changed files the checks run on. Deleted files are left out: checks like eslint or tsc fail on a path that is
// gone. Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only
// docs and must not trip them.
// A subagent answers for the files it wrote with the edit tools, not for another agent's in the same checkout. One
// that wrote none answers for nothing, unless it runs in a linked worktree of its own (an implementer that edited
// by shell): a subagent that only read was blocked three times over every change of the checkout. The session leaves
// out the files of its agents still running, which their own stop checks.
export function gateFiles({ input, root, changed, beforeReport }) {
  const sessionId = input.session_id;
  const agentId = input.agent_id || null;
  let files = changed.filter((f) => !f.startsWith('.zero-friction/') && !f.startsWith('.claude/') && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
  const sessionRoot = readState('session-start', sessionId || 'nosession')?.root;
  const ownWorktree = !!linkedWorktreeOf(root) && (agentName(input) === 'implementer' || (sessionRoot && pathKey(sessionRoot) !== pathKey(root)));
  if (agentId) {
    if (!beforeReport) markAgentStopped(sessionId, agentId);
    const mine = agentWrites(sessionId, agentId);
    if (mine.size) files = files.filter((f) => mine.has(pathKey(path.resolve(root, f))));
    else if (!ownWorktree) files = [];
  } else {
    const held = new Set(runningAgentWrites(sessionId).flatMap((a) => [...a.files]));
    if (held.size) files = files.filter((f) => !held.has(pathKey(path.resolve(root, f))));
  }
  return files;
}

// The working tree as one hash: HEAD, the diff from it and the untracked files with their size and time, so an edit
// to a new file changes it too (the ready note counts a repeat only when the session acted).
export function treeHash(root) {
  const untracked = (tryGit(['ls-files', '--others', '--exclude-standard'], root) || '').split('\n').filter(Boolean).slice(0, 2000)
    .map((f) => { try { const st = fs.statSync(path.join(root, f)); return `${f}:${st.size}:${st.mtimeMs}`; } catch { return f; } });
  return crypto.createHash('sha1').update(`${tryGit(['rev-parse', 'HEAD'], root)}|${tryGit(['diff', 'HEAD'], root)}|${untracked.join('\n')}`).digest('hex');
}
