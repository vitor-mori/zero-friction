---
type: shell
needs: trace
run: "grep -qx '.zf-slot' .git/info/exclude"
---
The WorktreeCreate hook (worktree-create.mjs) made the worktree: only it writes the slot file and adds `.zf-slot` to .git/info/exclude. Claude Code's built-in worktree creation does not.
