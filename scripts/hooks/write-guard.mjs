#!/usr/bin/env node
// PreToolUse: read-only agents cannot write; worktree sessions cannot write outside their worktree.
import path from 'node:path';
import { isMain } from '../lib/args.mjs';
import { readInput, deny, agentName } from '../lib/hookio.mjs';
import { loadConfig } from '../lib/config.mjs';

const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const READ_ONLY = ['reviewer', 'researcher'];

// Shell commands that change files, git state or installed packages.
const WRITE_SHELL = [
  /(^|[\s;&|(])(rm|mv|cp|mkdir|rmdir|touch|chmod|chown|ln|truncate|dd|install|patch)\s/,
  /(^|[^<>2&])>>?\s*(?!\/dev\/null|&)\S/,
  /\btee\b/, /\bsed\b[^|;&]*\s-i/, /\bperl\b[^|;&]*\s-i/,
  /\bgit\s+(commit|push|checkout|switch|reset|add|rm|mv|merge|rebase|cherry-pick|revert|stash|clean|restore|tag|branch\s+-[dDmM]|apply|am|worktree)\b/,
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|remove|uninstall|update|ci|publish|link)\b/,
  /\bpip3?\s+install\b/, /\bgh\s+pr\s+(create|merge|close|comment|review)\b/,
];
export function isWriteShell(cmd) { return WRITE_SHELL.some((rx) => rx.test(cmd || '')); }

export function worktreeRoot(p) {
  const m = p.split(path.sep).join('/').match(/^(.*\/\.claude\/worktrees\/[^/]+)/);
  return m ? m[1] : null;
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

  if (!WRITE_TOOLS.includes(tool)) process.exit(0);
  const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
  if (!target) process.exit(0);
  const abs = path.resolve(cwd, target);
  const wt = worktreeRoot(cwd);
  if (wt) {
    const rel = path.relative(wt, abs);
    // The delivery folder of the main checkout is the shared state channel; block agents write their block file there.
    const mainRoot = wt.replace(/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+$/, '');
    const shared = path.relative(path.join(mainRoot, '.zero-friction', 'deliveries'), abs);
    if (!shared.startsWith('..') && !path.isAbsolute(shared)) process.exit(0);
    if (rel.startsWith('..') || path.isAbsolute(rel)) deny(`This session works in the worktree ${wt}. Writing to ${abs} would change another checkout; write inside the worktree.`);
    process.exit(0);
  }
  if (agent === 'implementer') {
    let protect = false;
    try { protect = !!loadConfig(cwd).config.protectMainCheckout; } catch {}
    if (protect) deny('The implementer writes only inside its worktree (protectMainCheckout is on). Run it with worktree isolation.');
  }
}
