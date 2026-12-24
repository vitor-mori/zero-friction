// Claude Code keeps per-folder state in its user config (~/.claude.json, or $CLAUDE_CONFIG_DIR/.claude.json):
// projects["<folder>"], with hasTrustDialogAccepted among other things. The desktop app refuses a remote session in a
// folder that is not trusted ("Workspace ... is not trusted"), and the entry names the exact path, so a worktree moved
// with git worktree move loses it, and a new worktree outside the repository (worktree.dir ../worktrees/{repo}) has
// none: its first session asks for trust or hangs. These helpers carry trust from a folder to another one. Trust is
// only carried, never made: a source folder that was not trusted gives nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { samePath } from './plugin-scope.mjs';

export function claudeConfigFile(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
}

// Carries the trust of `from` to `to`. `move` moves the whole entry (the folder itself moved); otherwise only
// hasTrustDialogAccepted is copied to `to` (a new worktree of a trusted checkout). The new key is spelled like the old
// one (Windows keys use forward slashes). A key already there for `to` keeps its own values and only gets the trust.
// Written through a temporary file over a fresh read. Returns 'moved', 'copied', 'already trusted', 'not trusted' or
// 'no entry'.
function carryTrust(from, to, { move, file, platform }) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'no entry'; }
  const projects = data.projects || {};
  const key = Object.keys(projects).find((k) => samePath(k, from, platform));
  if (!key) return 'no entry';
  if (projects[key]?.hasTrustDialogAccepted !== true) return 'not trusted';
  const spelled = key.includes('/') && !key.includes('\\') ? to.replace(/\\/g, '/') : to;
  const existing = Object.keys(projects).find((k) => samePath(k, to, platform));
  if (!move && existing && projects[existing]?.hasTrustDialogAccepted === true) return 'already trusted';
  if (existing) projects[existing] = { ...projects[existing], hasTrustDialogAccepted: true };
  else projects[spelled] = move ? projects[key] : { hasTrustDialogAccepted: true };
  if (move) delete projects[key];
  data.projects = projects;
  const tmp = `${file}.zf-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
  return move ? 'moved' : 'copied';
}

// Moves projects[from] to projects[to] when from was trusted (wt.mjs move).
export function moveTrust(from, to, { file = claudeConfigFile(), platform = process.platform } = {}) {
  return carryTrust(from, to, { move: true, file, platform });
}

// Gives a new worktree the trust of the checkout it was made from (wt.mjs create, the WorktreeCreate hook). Tries each
// source in turn (the checkout the command ran in, then the main checkout) and stops at the first trusted one.
export function copyTrust(sources, to, { file = claudeConfigFile(), platform = process.platform } = {}) {
  let last = 'no entry';
  for (const from of [...new Set([].concat(sources).filter(Boolean))]) {
    const r = carryTrust(from, to, { move: false, file, platform });
    if (r === 'copied' || r === 'already trusted') return r;
    if (r === 'not trusted') last = r;
  }
  return last;
}
