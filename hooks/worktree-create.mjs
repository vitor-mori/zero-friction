#!/usr/bin/env node
// WorktreeCreate (Claude Code): creates the worktree with scripts/lib/worktree-create.mjs, the same code wt.mjs
// runs for any other agent, and prints only its path on stdout; everything else goes to stderr. The folder is
// worktree.dir (.claude/worktrees by default), so Claude Code sessions, subagents and Remote Control sessions in
// worktree mode get the same worktrees as Codex, Gemini CLI or a person using wt.mjs.
import { isMain } from '../scripts/lib/args.mjs';
import { readInput } from '../scripts/lib/hookio.mjs';
import { createWorktree } from '../scripts/lib/worktree-create.mjs';

export { createWorktree, includedFiles, wantsIndex, startPoint, localBase, defaultBranch, worktreePath } from '../scripts/lib/worktree-create.mjs';
export { portsFor, nextSlot } from '../scripts/lib/worktrees.mjs';

if (isMain(import.meta.url)) {
  // Hook mode reads JSON on stdin; CLI mode (used by workflow agents) takes --name.
  const cli = process.argv.indexOf('--name');
  const input = cli > 0 ? { name: process.argv[cli + 1], cwd: process.cwd() } : readInput();
  try {
    const wt = createWorktree(input.name || input.worktree_name || `wt-${process.pid}`, input.cwd || process.cwd());
    process.stdout.write(wt + '\n');
  } catch (e) {
    process.stderr.write(`zero-friction: ${e.message}\n`);
    process.exit(1);
  }
}
