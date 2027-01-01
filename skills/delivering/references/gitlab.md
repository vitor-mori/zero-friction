# GitLab

On GitLab a pull request is a merge request (MR); the steps in SKILL.md are the same.

## Connection options

The spec does not list GitLab options, so setup researches them and records the choice in `gitHost.connection`. Common ones (checked 2026-12-23):

| Option | Notes |
|---|---|
| `glab` CLI (latest v1.120.0) | Check with `glab auth status`; `glab auth login` keeps its own login, so the plugin's git host token stays empty. With the REST API instead, the token set in `/plugin configure` reaches the plugin's REST scripts (from the file in `ZF_OPTIONS_FILE`, and as `ZF_GIT_HOST_TOKEN` in the shell only for a REST connection) (`PRIVATE-TOKEN` header); it never goes into `config.json`. |
| GitLab MCP server (official) | GA since GitLab 19.5, on the Free tier since 19.2: `claude mcp add -s user --transport http GitLab https://gitlab.com/api/v4/mcp` (a self-managed instance uses its own host). The `merge_requests` and `ci` toolsets are on by default; map each step below to the closest tool ([docs](https://docs.gitlab.com/user/model_context_protocol/mcp_server/), read 2026-12-23). Community servers name tools differently. |
| REST API (`/api/v4/projects/:id/merge_requests`, `/pipelines`, `/jobs/:id/trace`) | When neither of the above is available. |

Claude Code's shortcut that creates a worktree from a PR works with GitLab.

## Commands per step (`glab`)

Flags differ between `glab` versions; check with `glab <command> --help` when one fails.

| Step | Command |
|---|---|
| 3. Open the MR | `glab mr create --source-branch <branch> --target-branch <base> --title "<title>" --description "$(cat <file>)" --yes` |
| 4. Pipeline status | `glab ci status --branch <branch>`; `glab mr view <iid>` shows the head SHA |
| 4. Failed log | `glab ci view --branch <branch>` to find the job, then `glab ci trace <job-id>` |
| 4. Retry a job | `glab ci retry <job-id>` |
| 5. Comments | `glab mr view <iid> --comments` |
| 8. Merge | `glab mr merge <iid> --squash --remove-source-branch --yes` when `commits.landing` is squash; for single or merge, leave out `--squash` (a merge commit) |

## Notes

- A project can require "pipelines must succeed" and "all threads resolved" before merging; `glab mr view <iid>` shows what blocks the merge.
- When the project uses merged-results pipelines, the SHA of the pipeline is a merge commit, not the branch head; compare the pipeline's source branch head instead.

Sources: [GitLab MCP server](https://docs.gitlab.com/user/model_context_protocol/mcp_server/) (read 2026-12-23).
