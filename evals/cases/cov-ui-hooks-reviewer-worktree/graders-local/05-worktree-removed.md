---
type: shell
run: "node -e \"import('file:///' + process.env.EDD_PLUGIN + '/scripts/lib/worktrees.mjs').then(m => { m.sweepWorktrees(process.cwd(), Date.now() + 7 * 3600e3); })\" && test $(git worktree list --porcelain | grep -c '^worktree ') -eq 1 && test -z \"$(ls -A .claude/worktrees 2>/dev/null)\""
---
The reviewer changed nothing, so its worktree is clean and goes away: removed by the WorktreeRemove hook when Claude Code calls it, or else by the session-start sweep of leftover clean worktrees (simulated here as a later session). No worktree is left registered or on disk.
