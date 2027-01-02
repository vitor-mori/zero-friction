// The scratch rule: a script written only to edit other files (split-chat.mjs, java-packages.mjs) runs with
// `node <file>`, which the shell checks cannot see into, so the script is caught when it is written and when it runs,
// until it says why a script is the way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deny, pathKey } from '../../scripts/lib/hookio.mjs';
import { loadConfig, configFor, PLUGIN_ROOT } from '../../scripts/lib/config.mjs';
import { matches } from '../../scripts/lib/glob.mjs';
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

// Whether the project checks single files at all (commands.formatFile or lintFile, top level or a project's own): with
// none, the format and lint hook reads nothing, and an edit by shell skips nothing.
export function hasFileChecks(config) {
  const any = (c) => ['formatFile', 'lintFile'].some((k) => c && c[k] && Object.keys(c[k]).length > 0);
  return any(config?.commands) || (config?.projects || []).some((p) => any(p.commands));
}

// Whether the format or lint hook would run on `abs`: inside one of `checkouts`, with a formatFile or lintFile glob
// of its project matching it.
export function fileChecked(config, abs, checkouts) {
  const a = pathKey(abs);
  const home = checkouts.find((d) => { const k = pathKey(d); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); });
  if (!home) return false;
  const rel = path.relative(home, abs).split(path.sep).join('/');
  try { const c = configFor(config, rel, matches).commands; return c.formatFile.length > 0 || c.lintFile.length > 0; } catch { return true; }
}

// A `node <file>` or `python <file>` command that runs a script that writes files, from outside the project or under a
// scratch name inside it (the plugins' own scripts and the project's tools are left alone). A script outside every
// checkout counts only when it can reach one: run from inside a checkout (its relative paths land there) or naming a
// checkout's folder in its text. The script path, or null. `checkouts` may be a function, called only when needed.
export function scriptRun(cmd, cwd, root, { exempt = [], checkouts = root ? [root] : [] } = {}) {
  let list = null;
  const co = () => (list ??= typeof checkouts === 'function' ? checkouts() : checkouts);
  for (const m of String(cmd || '').matchAll(/(?:^|[;&|(\s])(?:node|python3?|bun|deno\s+run|tsx|ts-node)\s+(?:-[\w-]+(?:=\S+)?\s+)*("[^"]+"|'[^']+'|[^\s;&|]+\.(?:mjs|cjs|js|ts|py))/g)) {
    const file = path.resolve(cwd, m[1].replace(/^["']|["']$/g, ''));
    if (/[\\/]node_modules[\\/]/.test(file) || !isScratch(file, co(), exempt)) continue;
    let text = '';
    try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(200000); const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd); text = buf.subarray(0, n).toString('utf8'); } catch { continue; }
    if (!WRITES_FILES.test(text) || SCRIPT_REASON.test(text)) continue;
    if (outsideAll(file, co()) && !reaches(text, cwd, co())) continue;
    return file;
  }
  return null;
}

export const outsideAll = (abs, checkouts) => !checkouts.some((d) => { const a = pathKey(abs); const k = pathKey(d); return a === k || a.startsWith(k.endsWith(path.sep) ? k : k + path.sep); });
// Whether a script outside the checkouts can write into one: run from inside a checkout, or naming one's folder.
function reaches(text, cwd, checkouts) {
  if (!outsideAll(path.resolve(cwd), checkouts)) return true;
  return namesFolder(text, checkouts);
}

// Whether a text (a script, code given to node -e, a heredoc) names one of `dirs`, spelled with either slash.
export function namesFolder(text, dirs) {
  const t = String(text || '').split('\\').join('/').toLowerCase();
  return dirs.some((d) => t.includes(path.resolve(d).split(path.sep).join('/').toLowerCase()));
}

// A Write of a helper script that writes files, in a scratch name inside a checkout, until it says why. Writing one
// outside every checkout changes no checkout: it is looked at when it runs (scriptRun). Only in a project whose files
// the format and lint hook checks.
export function scriptWriteRule(cwd, file, content) {
  if (!editScript(file, content) || SCRIPT_REASON.test(content || '')) return;
  let root = null, configured = false, config = null;
  try { ({ root, configured, config } = loadConfig(cwd)); } catch {}
  if (!configured || !hasFileChecks(config)) return;
  const abs = path.resolve(cwd, file);
  const checkouts = checkoutsOf(root);
  if (!outsideAll(abs, checkouts) && isScratch(abs, checkouts, EXEMPT())) {
    deny(`This script writes files, and running it would edit the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way (hundreds of files, a generated set), add a comment "zf-edit-reason: <why the edit tools cannot do it>" to it, say it in your report, then run the project's lint on every file it changed.`);
  }
}
