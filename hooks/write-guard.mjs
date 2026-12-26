#!/usr/bin/env node
// PreToolUse: read-only agents cannot write; worktree sessions cannot write outside their worktree;
// a new file in a place a registered generator creates is stopped once with the generator's command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, deny, agentName, bumpCounter } from '../scripts/lib/hookio.mjs';
import { loadConfig, generatorCreating, PLUGIN_ROOT } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { isFrozen } from '../scripts/lib/gates.mjs';
import { linkedWorktreeOf, mainCheckoutRoot, checkoutOf, allCheckouts } from '../scripts/lib/worktree-paths.mjs';

const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const READ_ONLY = ['reviewer', 'researcher'];

// Shell commands that change files, git state or installed packages.
const WRITE_SHELL = [
  /(^|[\s;&|(])(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|install|patch)\s/,
  /(^|[^<>2&=-])>>?\s*(?!\/dev\/null|&)\S/,
  /\btee\b/, /\bsed\b[^|;&]*\s-i/, /\bperl\b[^|;&]*\s-i/,
  /\bgit\s+(commit|push|checkout|switch|reset|add|rm|mv|merge|rebase|cherry-pick|revert|stash|clean|restore|tag|branch\s+-[dDmM]|apply|am|worktree\s+(add|remove|move|prune))\b/,
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|ci|publish|link)\b/,
  /\bpip3?\s+install\b/, /\bgh\s+pr\s+(create|merge|close|comment|review)\b/,
];
export function isWriteShell(cmd) { return WRITE_SHELL.some((rx) => rx.test(cmd || '')); }

// Shell commands that edit source files in place, which the per-file format and lint hook never sees: sed or perl
// in place, and a node or python script that writes files. Both sessions of one delivery edited this way (and python
// is often missing on Windows). The kind of edit, or null.
const EDIT_SHELL = [
  [/\bsed\b[^|;&]*\s-i/, 'sed -i'], [/\bperl\b[^|;&]*\s-i/, 'perl -i'],
];
const NODE_WRITES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync)\b/;
const PY_WRITES = /\bopen\([^)]*['"][wa]\+?['"]|\.write_text\(|\.write_bytes\(/;
// The code a `node -e` / `python -c` call runs (its quoted argument) or a heredoc fed to `node -` / `python -`, so a
// word in a later command (`; grep writeFileSync`, a commit message) is not taken for the script.
function inlineCode(cmd, interp, flags) {
  const out = [];
  const q = `("((?:[^"\\\\]|\\\\.)*)"|'([^']*)')`;
  for (const m of cmd.matchAll(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+(?:[^;&|]*?\\s)?(?:${flags})\\s+${q}`, 'g'))) out.push(m[2] ?? m[3] ?? '');
  const h = cmd.match(new RegExp(`(?:^|[;&|(\\s])${interp}\\s+-\\s*<<-?\\s*['"]?(\\w+)['"]?\\n([\\s\\S]*?)\\n\\1(\\n|$)`));
  if (h) out.push(h[2]);
  return out;
}
// A script file written only to edit others (split-chat.mjs, java-packages.mjs): it runs with `node <file>`, which
// the shell check above cannot see into, so the script itself is caught when it is written. True when the file is a
// script whose text writes files.
const SCRIPT_FILE = /\.(mjs|cjs|js|ts|py)$/i;
const WRITES_FILES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync|write_text|write_bytes)\b|\bopen\([^)]*['"][wa]\+?['"]/;
export function editScript(file, content) {
  return SCRIPT_FILE.test(file || '') && WRITES_FILES.test(content || '');
}

export function editShell(cmd) {
  const c = String(cmd || '');
  const hit = EDIT_SHELL.find(([rx]) => rx.test(c));
  if (hit) return hit[1];
  if (inlineCode(c, 'node', '-e|--eval|-p|--print').some((x) => NODE_WRITES.test(x))) return 'node writing files';
  if (inlineCode(c, 'python3?', '-c').some((x) => PY_WRITES.test(x))) return 'python writing files';
  return null;
}

// A path a session writes for itself: outside every checkout of the repository (and outside the plugins), the
// system's temporary folder included, or in a folder named tmp, temp or scratch. A file name such as clean-tmp.mjs or
// temp-files.ts is project code, and so is a sibling worktree's source.
export function isScratch(abs, checkouts = [], exempt = []) {
  const under = (d) => abs === d || abs.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
  if (exempt.some(under)) return false;
  const home = checkouts.find(under);
  if (!home) return true;
  return path.relative(home, abs).split(path.sep).slice(0, -1).some((seg) => /^(\.?tmp|temp|scratch)$/i.test(seg));
}

// The reason a session gives for editing by script, which lets that one command or script through: the env
// assignment ZF_EDIT_REASON="..." in front of the command, or a `zf-edit-reason: ...` comment in the script. Turning a
// command away only once let every later one through with no reason, and the sessions took that as leave.
export const REASON = /\bZF_EDIT_REASON=("[^"]{8,}"|'[^']{8,}'|\S{8,})/;
export const SCRIPT_REASON = /zf-edit-reason:\s*\S.{6,}/i;

const EXEMPT = () => [PLUGIN_ROOT, path.join(os.homedir(), '.claude'), path.join(os.homedir(), '.codex')];
// Every checkout of the repository (main and linked worktrees): a session in one may run or write another's code.
function checkoutsOf(root) {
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

// The reminder for a hand-written file that a generator creates, or null. Asked once per file and session:
// a second Write of the same path goes through, so a generator that does not fit never blocks the work.
export function generatorReminder(root, config, abs, key) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || fs.existsSync(abs)) return null;
  const g = generatorCreating(config, rel, matches);
  if (!g) return null;
  if (bumpCounter('generator', `${key}-${rel}`) > 1) return null;
  return `${rel} is the kind of file the "${g.name}" generator creates. Run it instead of writing the file by hand: preview with \`${g.command}${g.dryRun ? ` ${g.dryRun}` : ' --dry-run'}\`, then run it for real, and edit only what it does not cover. If this generator does not fit this file, write it again and say why in your report.`;
}

// The worktree a session is isolated in, or null: a linked worktree under .claude/worktrees, or one the plugin set
// up anywhere else (worktree.dir, or another agent's worktree prepared with wt.mjs setup). A worktree made by hand
// and only given ports (adopted) is not isolated.
export function worktreeRoot(p) {
  const m = p.split(path.sep).join('/').match(/^(.*\/\.claude\/worktrees\/[^/]+)/);
  if (m) return m[1].split('/').join(path.sep);
  const top = linkedWorktreeOf(p);
  if (!top) return null;
  try {
    const slot = JSON.parse(fs.readFileSync(path.join(top, '.zf-slot'), 'utf8'));
    return slot.adopted ? null : top;
  } catch { return null; }
}

if (isMain(import.meta.url)) {
  const input = readInput();
  const tool = input.tool_name;
  const cwd = input.cwd || process.cwd();
  const agent = agentName(input);

  if (READ_ONLY.includes(agent)) {
    if (WRITE_TOOLS.includes(tool)) deny(`The ${agent} agent is read-only. Report the change as a finding instead of making it.`);
    if (tool === 'Bash' && isWriteShell(input.tool_input?.command)) deny(`The ${agent} agent is read-only; this shell command writes. Use read-only commands (git diff, git log, cat, grep, tests without --update).`);
    process.exit(0);
  }

  if (tool === 'Bash') {
    const cmd = input.tool_input?.command;
    let root = null, configured = false;
    try { ({ root, configured } = loadConfig(cwd)); } catch {}
    // Every time, until the command carries its reason: a second try with no reason is the same edit.
    if (configured && !REASON.test(cmd || '')) {
      const kind = editShell(cmd);
      if (kind) deny(`Edit files with the Edit and Write tools, not with ${kind}: the format and lint hook checks only what those tools write (base rule 6). If the edit tools really cannot make this change (hundreds of files, a binary, a generated set), put the reason in front of the command, ZF_EDIT_REASON="<why the edit tools cannot do it>" <command>, say it in your report, then run the project's lint on every file it changed.`);
      const script = scriptRun(cmd, cwd, root, { exempt: EXEMPT(), checkouts: checkoutsOf(root) });
      if (script) deny(`${script} writes files, and running it edits the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way, add a comment "zf-edit-reason: <why>" to it or put ZF_EDIT_REASON="<why>" in front of the command, say it in your report, then run the project's lint on every file it changed.`);
    }
  }
  // A helper script that writes files, outside the project or in a scratch name inside it, until it says why.
  if (tool === 'Write' && editScript(input.tool_input?.file_path, input.tool_input?.content) && !SCRIPT_REASON.test(input.tool_input?.content || '')) {
    let root = null, configured = false;
    try { ({ root, configured } = loadConfig(cwd)); } catch {}
    const abs = path.resolve(cwd, input.tool_input.file_path);
    if (configured && isScratch(abs, checkoutsOf(root), EXEMPT())) {
      deny(`This script writes files, and running it would edit the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way (hundreds of files, a generated set), add a comment "zf-edit-reason: <why the edit tools cannot do it>" to it, say it in your report, then run the project's lint on every file it changed.`);
    }
  }
  if (!WRITE_TOOLS.includes(tool)) process.exit(0);
  // One call can write several files (a Codex apply_patch): each one is checked.
  for (const target of input.files) checkWrite(input, tool, cwd, agent, path.resolve(cwd, target));
  process.exit(0);
}

function checkWrite(input, tool, cwd, agent, abs) {
  // paths.frozen: files that must not change once they exist (a released version's guide). New files are fine.
  try {
    const { root, configured, config } = loadConfig(cwd);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (configured && !rel.startsWith('..') && fs.existsSync(abs) && isFrozen(config, rel)) deny(`${rel} is frozen (paths.frozen): it belongs to a version already released. Put the change in the current version's file instead; if this file really must change, the person edits paths.frozen first.`);
  } catch { /* a broken config never blocks a write */ }
  if (tool === 'Write') {
    try {
      const { root, configured, config } = loadConfig(cwd);
      const msg = configured && generatorReminder(root, config, abs, `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`);
      if (msg) deny(msg);
    } catch { /* a broken config never blocks a write */ }
  }
  const wt = worktreeRoot(cwd);
  if (wt) {
    const rel = path.relative(wt, abs);
    // The delivery folders of the repository's checkouts are the shared state channel: the plan lives in the checkout
    // the work happens in (the main checkout or a linked worktree, such as an issue's own), and block agents may write
    // their block file there.
    const mainRoot = mainCheckoutRoot(wt);
    const target = checkoutOf(abs);
    if (target && path.resolve(target.main) === path.resolve(mainRoot)) {
      const shared = path.relative(path.join(target.top, '.zero-friction', 'deliveries'), abs);
      if (!shared.startsWith('..') && !path.isAbsolute(shared)) return;
    }
    if (rel.startsWith('..') || path.isAbsolute(rel)) deny(`This session works in the worktree ${wt}. Writing to ${abs} would change another checkout; write inside the worktree.`);
    return;
  }
  if (agent === 'implementer') {
    let protect = false;
    try { protect = !!loadConfig(cwd).config.protectMainCheckout; } catch {}
    if (protect) deny('The implementer writes only inside its worktree (protectMainCheckout is on). Run it with worktree isolation.');
  }
}
