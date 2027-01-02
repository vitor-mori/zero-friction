# GitHub

## Connection options

`gitHost.connection` names the option chosen at setup.

| Option | When | Notes |
|---|---|---|
| `gh` CLI (recommended) | Default for most projects | Check with `gh auth status`; `gh auth login` keeps its own login, so the plugin's git host token stays empty. With the REST API instead, the token set in `/plugin configure` reaches the plugin's REST scripts (from the file in `ZF_OPTIONS_FILE`, and as `ZF_GIT_HOST_TOKEN` in the shell only for a REST connection) (`Authorization: Bearer`); it never goes into `config.json`. |
| GitHub MCP server | The team already uses it, or `gh` cannot be installed | Tool names vary by server version; read the server's tool list and map each step below to the closest tool. |

Claude Code's shortcut that creates a worktree from a PR works with GitHub.

## Commands per step

Replace `<pr>` with the PR number or URL. Check flags with `gh <command> --help` when a command fails; they change between versions.

| Step | Command |
|---|---|
| 3. Open the PR | `gh pr create --base <base> --head <branch> --title "<title>" --body-file <file>` |
| 4. Read the pipeline once | `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/pr-pipeline.mjs" --json`: check runs and statuses of the head commit, the failed log command, a Self-Healing proposal from Nx Cloud's PR comment |
| 4. Head commit | `gh pr view <pr> --json headRefOid --jq .headRefOid` |
| 4. Wait for checks | `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/pr-pipeline.mjs" --json` again, a minute or two after the last read, while it exits 3 (running, or no run for the head commit yet); each read also stops the runs a newer push replaced. Not `gh pr checks --watch` or a loop over `gh api …/check-runs`: they block the session and stop nothing |
| 4. Failed log | `gh run list --branch <branch> --limit 5`, then `gh run view <run-id> --log-failed` |
| 4. Rerun failed jobs | `gh run rerun <run-id> --failed` |
| 4. Stop older runs | `pr-pipeline.mjs` cancels them on each read once the head commit's workflow has a run (`POST /repos/{o}/{r}/actions/runs/{id}/cancel`, Actions write, read 2026-12-31); a `concurrency` group with `cancel-in-progress: true` in the workflow does it in the pipeline itself |
| 5. Comments | `gh pr view <pr> --json reviews,comments` for the conversation; `gh api repos/{owner}/{repo}/pulls/<number>/comments` for comments on lines |
| 8. Mergeability | `gh pr view <pr> --json mergeable,mergeStateStatus` (`BEHIND` → rebase; `DIRTY` → conflicts) |
| 8. Allowed methods | `gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed` |
| 8. Merge | `gh pr merge <pr> <method> --delete-branch`; `<method>` follows `commits.landing`: `--squash` for squash, `--merge` (a merge commit) for single or merge. When the repository does not allow that method, stop and ask instead of picking another |

## Notes

- `statusCheckRollup` (`gh pr view <pr> --json statusCheckRollup`) also lists checks from services outside GitHub Actions; their logs are behind each check's `detailsUrl`.
- When the PR body is long, write it to a temporary file and pass `--body-file`, so quoting does not break the shell command.

Sources: [gh media in issues and PRs](https://github.blog/changelog/2026-09-01-github-cli-media-in-issues-pull-requests-and-comments) (gh 2.99.0).
