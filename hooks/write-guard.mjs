#!/usr/bin/env node
// PreToolUse: read-only agents cannot write; worktree sessions cannot write outside their worktree;
// a new file in a place a registered generator creates is stopped once with the generator's command.
import fs from 'node:fs';
import path from 'node:path';
import { isMain } from '../scripts/lib/args.mjs';
import { readInput, deny, agentName, bumpCounter } from '../scripts/lib/hookio.mjs';
import { loadConfig, generatorCreating } from '../scripts/lib/config.mjs';
import { matches } from '../scripts/lib/glob.mjs';
import { isFrozen } from '../scripts/lib/gates.mjs';
import { linkedWorktreeOf, mainCheckoutRoot, checkoutOf } from '../scripts/lib/worktree-paths.mjs';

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
  [/\bnode\b[^|;&]*\s(-e|--eval|-p|-)(\s|$)[\s\S]*\b(writeFileSync|appendFileSync|writeFile|appendFile)\b/, 'node writing files'],
  [/\bpython3?\b[\s\S]*(\bopen\([^)]*['"][wa]\+?['"]|\.write_text\(|\.write_bytes\()/, 'python writing files'],
];
// A script file written only to edit others (split-chat.mjs, java-packages.mjs): it runs with `node <file>`, which
// the shell check above cannot see into, so the script itself is caught when it is written. True when the file is a
// script whose text writes files.
const SCRIPT_FILE = /\.(mjs|cjs|js|ts|py)$/i;
const WRITES_FILES = /\b(writeFileSync|appendFileSync|writeFile|appendFile|renameSync|copyFileSync|write_text|write_bytes)\b|\bopen\([^)]*['"][wa]\+?['"]/;
export function editScript(file, content) {
  return SCRIPT_FILE.test(file || '') && WRITES_FILES.test(content || '');
}

export function editShell(cmd) {
  const hit = EDIT_SHELL.find(([rx]) => rx.test(cmd || ''));
  return hit ? hit[1] : null;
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
    const kind = editShell(input.tool_input?.command);
    let configured = false;
    try { configured = loadConfig(cwd).configured; } catch {}
    // Asked once per kind and session: a second try goes through, for the rare edit the tools cannot make.
    if (kind && configured && bumpCounter('edit-shell', `${input.session_id || 'nosession'}-${input.agent_id || 'main'}-${kind}`) === 1) {
      deny(`Edit files with the Edit and Write tools, not with ${kind}: the format and lint hook checks only what those tools write (base rule 6). If the edit tools really cannot make this change (hundreds of files, a binary), run the command again and say why in your report, then run the project's lint on those files.`);
    }
  }
  // A helper script that writes files, outside the project or in a scratch name inside it: asked once per session.
  if (tool === 'Write' && editScript(input.tool_input?.file_path, input.tool_input?.content)) {
    let root = null, configured = false;
    try { ({ root, configured } = loadConfig(cwd)); } catch {}
    const abs = path.resolve(cwd, input.tool_input.file_path);
    const rel = root ? path.relative(root, abs) : '..';
    const scratch = rel.startsWith('..') || path.isAbsolute(rel) || /(^|[\\/.-])(tmp|temp|scratch)([\\/.-]|$)/i.test(rel);
    if (configured && scratch && bumpCounter('edit-script', `${input.session_id || 'nosession'}-${input.agent_id || 'main'}`) === 1) {
      deny(`This script writes files, and running it would edit the project where the format and lint hook never looks (base rule 6). Make the edits with the Edit and Write tools instead. If a script really is the way (hundreds of files, a generated set), write it again and say why in your report, then run the project's lint on every file it changed.`);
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
