// Claude Code keeps per-folder state in its user config (~/.claude.json, or $CLAUDE_CONFIG_DIR/.claude.json):
// projects["<folder>"], with hasTrustDialogAccepted among other things. The desktop app refuses a remote session in a
// folder that is not trusted ("Workspace ... is not trusted"), and the entry names the exact path, so a worktree moved
// with git worktree move loses it. These helpers carry that entry to the new path. Trust is only moved, never made:
// an old folder that was not trusted gives nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { samePath } from './plugin-scope.mjs';

export function claudeConfigFile(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
}

// Moves projects[from] to projects[to] when from was trusted. The new key is spelled like the old one (Windows keys use
// forward slashes). A key already there for `to` keeps its own values and only gets the trust. Written through a
// temporary file over a fresh read. Returns 'moved', 'not trusted' or 'no entry'.
export function moveTrust(from, to, { file = claudeConfigFile(), platform = process.platform } = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'no entry'; }
  const projects = data.projects || {};
  const key = Object.keys(projects).find((k) => samePath(k, from, platform));
  if (!key) return 'no entry';
  if (projects[key]?.hasTrustDialogAccepted !== true) return 'not trusted';
  const spelled = key.includes('/') && !key.includes('\\') ? to.replace(/\\/g, '/') : to;
  const existing = Object.keys(projects).find((k) => samePath(k, to, platform));
  if (existing) projects[existing] = { ...projects[existing], hasTrustDialogAccepted: true };
  else projects[spelled] = projects[key];
  delete projects[key];
  const tmp = `${file}.zf-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
  return 'moved';
}
