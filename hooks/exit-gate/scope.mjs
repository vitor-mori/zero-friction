// What the exit gate answers for: the files of this session or agent, whether a run-delivery workflow still runs, and
// the tree an implementer's report passed on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentName, readState, pathKey } from '../../scripts/lib/hookio.mjs';
import { tryGit, changedFiles } from '../../scripts/lib/run.mjs';
import { ownBase } from '../../scripts/lib/branch-start.mjs';
import { changedLinesChecks } from '../../scripts/checks/changed-lines.mjs';
import { agentWrites, markAgentStopped, runningAgentWrites } from '../../scripts/lib/session-work.mjs';
import { linkedWorktreeOf } from '../../scripts/lib/worktree-paths.mjs';
import { isUnchecked } from '../../scripts/lib/unchecked.mjs';
import { storeFile } from '../../scripts/checks/known-failures.mjs';

// The main session stopping while a run-delivery workflow is still running (Stop input's background_tasks, Claude
// Code 2.1.145 and later).
export function runningDelivery(tasks) {
  return Array.isArray(tasks) && tasks.some((t) => t && t.type === 'workflow' && /run-delivery/.test(`${t.name || ''} ${t.description || ''}`) && !/^(completed|done|failed|killed|stopped|cancell?ed)$/i.test(t.status || ''));
}

// The changed files the checks run on. Deleted files are left out: checks like eslint or tsc fail on a path that is
// gone. Markdown (specs, ADRs, AGENTS.md, usage skills) is not what build and test checks guard; setup writes only
// docs and must not trip them. Nor are the paths no check reads (lib/unchecked.mjs: agent tooling such as .claude/,
// .codex/, .gemini/, the plugin's own state, and paths.unchecked).
// A subagent answers for the files it wrote with the edit tools, not for another agent's in the same checkout. One
// that wrote none answers for nothing, unless it runs in a linked worktree of its own (an implementer that edited
// by shell): a subagent that only read was blocked three times over every change of the checkout. The session leaves
// out the files of its agents still running, which their own stop checks.
export function gateFiles({ input, root, changed, beforeReport, config = {} }) {
  const sessionId = input.session_id;
  const agentId = input.agent_id || null;
  let files = changed.filter((f) => !isUnchecked(config, f) && !f.endsWith('.md') && fs.existsSync(path.join(root, f)));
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

// What the checks of the gate read, as one hash: the commands (each project's own, changedLines and tagRules among
// them), the gate's own files, every changed file the affected checks may read with its content or "gone" (a file
// deleted since the base still matters: a.ts that imports a deleted b.ts no longer type-checks), the tree the session
// started from and, with commands.changedLines, the branch's own start and every file it changed since (runChangedLines
// reads that list, Markdown and agent tooling included). Equal to the hash of the last stop that passed, the checks
// would read the same and are not run again: a turn that only answered a question once ran the whole type check of
// everything the session had changed before.
export function gateSignature(root, config, files, gateBase, { changed = null, lineBase = undefined } = {}) {
  const h = crypto.createHash('sha1');
  const content = (f) => { try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(root, f))).digest('hex'); } catch { return 'gone'; } };
  const treeOf = (ref) => (ref ? tryGit(['rev-parse', `${ref}^{tree}`], root) || ref : '');
  h.update(JSON.stringify([config.commands || {}, (config.projects || []).map((p) => [p.path, p.commands || {}]), config.tagRules || {}]));
  h.update(`|${treeOf(gateBase)}|${[...files].sort().join('\0')}`);
  const read = (changed || changedFiles(root, config.gitHost?.baseBranch || 'main', gateBase)).filter((f) => !isUnchecked(config, f) && !f.endsWith('.md'));
  for (const f of [...new Set([...files, ...read])].sort()) h.update(`|${f}:${content(f)}`);
  if (changedLinesChecks(config).length) {
    const from = lineBase === undefined ? ownBase(root, config) : lineBase;
    h.update(`|lines:${treeOf(from)}`);
    for (const f of changedFiles(root, config.gitHost?.baseBranch || 'main', from).sort()) h.update(`|${f}:${content(f)}`);
  }
  return h.digest('hex');
}

// What the gate keeps for a pass: the signature alone, or, when the checks failed only with failures the person
// accepted (checks/known-failures.mjs), the signature with a hash of the records and their earliest end, so the pass
// stops counting the moment a record ends, changes or is removed.
export function passMark(root, signature, accepted = []) {
  if (!accepted.length) return signature;
  const until = accepted.map((a) => a.expires).filter(Boolean).sort()[0] || '';
  return { signature, known: knownHash(root), until };
}

// True when what was kept for the last pass still stands for this signature.
export function samePass(root, kept, signature, now = Date.now()) {
  if (typeof kept === 'string') return kept === signature;
  if (!kept || kept.signature !== signature || kept.known !== knownHash(root)) return false;
  // A record lasts through its end date (known-failures.mjs reads expires as that day's start: past it, expired).
  return !kept.until || Date.parse(kept.until) >= now;
}

function knownHash(root) {
  let text = '';
  try { text = fs.readFileSync(storeFile(root), 'utf8'); } catch {}
  return crypto.createHash('sha1').update(text).digest('hex');
}
