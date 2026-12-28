// The scratch rule: a script written only to edit other files (split-chat.mjs, java-packages.mjs) runs with
// `node <file>`, which the shell checks cannot see into, so the script is caught when it is written and when it runs,
// until it says why a script is the way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deny, pathKey } from '../../scripts/lib/hookio.mjs';
import { loadConfig, PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { mainCheckoutRoot, allCheckouts } from '../../scripts/lib/worktree-paths.mjs';

// True when the file is a script whose text writes files.
const SCRIPT_FILE = /\.(mjs|cjs|js|ts|py)$/i;
const WRITES_FILES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync|write_text|write_bytes)\b|\bopen\([^)]*['"][wa]\+?['"]/;
export function editScript(file, content) {
  return SCRIPT_FILE.test(file || '') && WRITES_FILES.test(content || '');
}

// The reason a script gives for editing by script, which lets it through: a `zf-edit-reason: ...` comment.
export const SCRIPT_REASON = /zf-edit-reason:\s*\S.{6,}/i;

// A path a session writes for itself: outside every checkout of the repository (and outside the plugins), the
// system's temporary folder included, or in a folder named tmp, temp or scratch. A file name such as clean-tmp.mjs or
// temp-files.ts is project code, and so is a sibling worktree's source.
// Compared as pathKey: on Windows a session can spell the checkout c:\dev while git says C:\Dev.
export function isScratch(abs, checkouts = [], exempt = [], platform = process.platform) {
  const a = pathKey(abs, platform);
  const under = (d) => { const k = pathKey(d, platform); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); };
  if (exempt.some(under)) return false;
  const home = checkouts.find(under);
  if (!home) return true;
  return a.slice(pathKey(home, platform).length).split(path.sep).filter(Boolean).slice(0, -1).some((seg) => /^(\.?tmp|temp|scratch)$/i.test(seg));
}

export const EXEMPT = () => [PLUGIN_ROOT, path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.codex')];
// Every checkout of the repository (main and linked worktrees): a session in one may run or write another's code.
export function checkoutsOf(root) {
  if (!root) return [];
  try { return [...new Set([root, ...allCheckouts(mainCheckoutRoot(root))].map((p) => path.resolve(p)))]; } catch { return [root]; }
}

// A `node <file>` or `python <file>` command that runs a script that writes files, from outside the project or under a
// scratch name inside it (the plugins' own scripts and the project's tools are left alone). The script path, or null.
export function scriptRun(cmd, cwd, root, { exempt = [], checkouts = root ? [root] : [] } = {}) {
  for (const m of String(cmd || '').matchAll(/(?:^|[;&|(\s])(?:node|python3?|bun|deno\s+run|tsx|ts-node)\s+(?:-[\w-]+(?:=\S+)?\s+)*("[^"]+"|'[^']+'|[^\s;&|]+\.(?:mjs|cjs|js|ts|py))/g)) {
    const file = path.resolve(cwd, m[1].replace(/^["']|["']$/g, ''));
    if (/[\\/]node_modules[\\/]/.test(file) || !isScratch(file, checkouts, exempt)) continue;
    let text = '';
    try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); text = buf.subarray(0, n).toString('utf8'); } catch { continue; }
    if (WRITES_FILES.test(text) && !SCRIPT_REASON.test(text)) return file;
  }
  return null;
}

// A Write of a helper script that writes files, outside the project or in a scratch name inside it, until it says why.
export function scriptWriteRule(cwd, file, content) {
  if (!editScript(file, content) || SCRIPT_REASON.test(content || '')) return;
  let root = null, configured = false;
  try { ({ root, configured } = loadConfig(cwd)); } catch {}
  const abs = path.resolve(cwd, file);
  if (configured && isScratch(abs, checkoutsOf(root), EXEMPT())) {
    deny(`This script writes files, and running it would edit the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way (hundreds of files, a generated set), add a comment "zf-edit-reason: <why the edit tools cannot do it>" to it, say it in your report, then run the project's lint on every file it changed.`);
  }
}
