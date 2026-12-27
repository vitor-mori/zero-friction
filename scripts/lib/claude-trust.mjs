// Claude Code keeps per-folder state in its user config (~/.claude.json, or $CLAUDE_CONFIG_DIR/.claude.json):
// projects["<folder>"], with hasTrustDialogAccepted among other things. The desktop app refuses a remote session in a
// folder that is not trusted ("Workspace ... is not trusted"), and the entry names the exact path, so a worktree moved
// with git worktree move loses it, and a new worktree outside the repository (worktree.dir ../worktrees/{repo}) has
// none: its first session asks for trust or hangs. These helpers carry trust from a folder to another one. Trust is
// only carried, never made: a source folder that was not trusted gives nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { samePath } from './worktree-paths.mjs';
import { sleep } from './run.mjs';

export function claudeConfigFile(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
}

// Carries the trust of `from` to `to`. `move` moves the whole entry (the folder itself moved); otherwise only
// hasTrustDialogAccepted is copied to `to` (a new worktree of a trusted checkout). The new key is spelled like the old
// one (Windows keys use forward slashes). A key already there for `to` keeps its own values and only gets the trust.
// Returns 'moved', 'copied', 'already trusted', 'not trusted' or 'no entry'.
function carryTrust(from, to, { move, file, platform }) {
  return rewrite(file, (data) => trustChange(data, from, to, move, platform));
}

// Applies `change` to a fresh read of `file` and writes the result through a temporary file with the file's own
// permissions (~/.claude.json is often readable only by its owner). Claude Code writes the file all the time: when it
// changed between the read and the write, the read and the change are done again (three tries), so its write is not
// lost. Windows refuses a rename while another process has the file open, so the rename is tried again for a few
// seconds. `change` returns { result, write }.
function rewrite(file, change) {
  for (let attempt = 0; ; attempt++) {
    let stat; let data;
    try { stat = fs.statSync(file); data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'no entry'; }
    const { result, write } = change(data);
    if (!write) return result;
    const tmp = `${file}.zf-${process.pid}`;
    const mode = stat.mode & 0o777;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
    try { fs.chmodSync(tmp, mode); } catch {}
    let now = null;
    try { now = fs.statSync(file); } catch {}
    if (now && (now.mtimeMs !== stat.mtimeMs || now.size !== stat.size) && attempt < 2) { fs.rmSync(tmp, { force: true }); continue; }
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return result; } catch (e) {
        if (i >= 40 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
        sleep(50 + Math.floor(Math.random() * 50));
      }
    }
  }
}

function trustChange(data, from, to, move, platform) {
  const keep = (result) => ({ result, write: false });
  const projects = data.projects || {};
  const key = Object.keys(projects).find((k) => samePath(k, from, platform));
  if (!key) return keep('no entry');
  if (projects[key]?.hasTrustDialogAccepted !== true) return keep('not trusted');
  const spelled = key.includes('/') && !key.includes('\\') ? to.replace(/\\/g, '/') : to;
  const existing = Object.keys(projects).find((k) => samePath(k, to, platform));
  if (!move && existing && projects[existing]?.hasTrustDialogAccepted === true) return keep('already trusted');
  if (existing) projects[existing] = { ...projects[existing], hasTrustDialogAccepted: true };
  else projects[spelled] = move ? projects[key] : { hasTrustDialogAccepted: true };
  if (move && !samePath(key, existing || spelled, platform)) delete projects[key];
  data.projects = projects;
  return { result: move ? 'moved' : 'copied', write: true };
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
