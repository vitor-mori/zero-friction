# Bitbucket

## Connection options

`gitHost.connection` names the option chosen at setup. Through the MCP server or the CLI, the plugin's token options stay empty. With the REST API, the Atlassian API token and its account email set in `/plugin configure` reach scripts as `ZF_GIT_HOST_TOKEN` and `ZF_API_USER`, sent as Basic auth (email as user, token as password); neither goes into `config.json`. `token-guide.mjs` lists the scopes.

| Option | What it covers | Notes |
|---|---|---|
| Atlassian Rovo MCP server | Creates and merges PRs, reads pipelines ([announcement](https://www.atlassian.com/blog/bitbucket/the-atlassian-rovo-mcp-server-now-supports-bitbucket-cloud)) | Recommended when the team already uses Atlassian tools; one connection also serves a Jira tracker. Tool names come from the server; map each step to the closest tool. |
| TWG CLI | Bitbucket surface of Atlassian's CLI ([docs](https://developer.atlassian.com/cloud/twg-cli/surfaces/bitbucket)) | Read the command names from `--help`; they are not listed here because they were not checked. |
| REST API 2.0 | Everything, with more calls | Endpoints below are **not confirmed** (the official page did not open when the spec was written). Check each against Atlassian's API reference before relying on it. |

Claude Code's shortcut that creates a worktree from a PR does not work with Bitbucket; create worktrees from the branch instead. Whether the Nx MCP reads Bitbucket pipelines is not confirmed either.

## REST endpoints per step (not confirmed)

Base: `https://api.bitbucket.org/2.0/repositories/{workspace}/{repo_slug}`.

| Step | Request |
|---|---|
| 3. Open the PR | `POST /pullrequests` with `title`, `description`, `source.branch.name`, `destination.branch.name` |
| 4. Pipelines of the branch | `GET /pipelines/?target.branch=<branch>&sort=-created_on` (compare `target.commit.hash` with the branch head) |
| 4. Failed step log | `GET /pipelines/{pipeline_uuid}/steps/`, then `GET /pipelines/{pipeline_uuid}/steps/{step_uuid}/log` |
| 4. Rerun | `POST /pipelines/` with the same `target` (Bitbucket starts a new run rather than rerunning a step) |
| 5. Comments | `GET /pullrequests/{id}/comments` (comments on lines carry an `inline` field) |
| 8. Merge | `POST /pullrequests/{id}/merge` with `merge_strategy: "squash"` and `close_source_branch: true` |

## Notes

- Bitbucket Pipelines reruns start a new pipeline, so a rerun has a new UUID; follow that one.
- With Nx Cloud, its self-healing CI and status reading work through Nx's own tooling regardless of the host; whether that holds for Bitbucket is the open point above.
