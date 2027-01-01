# Bitbucket

## Connection options

`gitHost.connection` names the option chosen at setup. Through the MCP server or the CLI, the plugin's token options stay empty. With the REST API, the Atlassian API token and its account email set in `/plugin configure` reach the plugin's REST scripts (from the file in `ZF_OPTIONS_FILE`, and as `ZF_GIT_HOST_TOKEN` and `ZF_API_USER` in the shell only for a REST connection), sent as Basic auth (email as user, token as password); neither goes into `config.json`. `token-guide.mjs` lists the scopes.

| Option | What it covers | Notes |
|---|---|---|
| Atlassian Rovo MCP server, v2 (`https://mcp.atlassian.com/v2/mcp`) | PRs (create, update, merge, approve, comments, tasks, diff), pipelines (read, run, step logs), commit reports, deployments, branches | Bitbucket tools exist only on v2, are not primary, so they are reached with `discover` and `executeRead`, `executeWrite` or `executeDestructive` (names such as `createBitbucketRepoPullRequest`, `mergeBitbucketRepoPullRequest`, `addBitbucketRepoPullRequestComment`, `listBitbucketRepoPipelines`, `getBitbucketRepoPipelineStepLog`); a server added with `?tools=all` lists them all by name. Bitbucket tools work over OAuth 2.1 or an API token with the agent-interface scopes (`read:bitbucket:agent-interface`, `write:bitbucket:agent-interface`), once an org admin turns on read_bitbucket and write_bitbucket; the workspace must be linked to an Atlassian organization. After login, check that discover finds them; otherwise use REST. A community thread (undated) says the agent-interface scopes did not show when creating a personal token; then OAuth or REST. Checked against [Rovo MCP supported tools](https://developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools/) (updated 2026-12-11). |
| REST API 2.0 (`scripts/delivery/bitbucket.mjs`) | Every step below | Needs the git host token (Atlassian API token, app Bitbucket, scopes in `token-guide.mjs`) and the account email; no admin step. The fallback when the MCP lists no Bitbucket tool. |
| TWG CLI | Bitbucket surface of Atlassian's Teamwork Graph CLI ([docs](https://developer.atlassian.com/cloud/twg-cli/surfaces/bitbucket), dated 2026-03-27) | `twg login --product bitbucket`; `twg bitbucket pull-requests query`, `get`, `create`, approve, merge, decline, comments and tasks; `twg bitbucket pipeline query`. The docs page is old, so confirm flags with `--help`. Atlassian also publishes a verified Claude Code plugin, "Atlassian Teamwork Graph CLI" (`/twg-setup`, [listing](https://claude.com/plugins/atlassian-twg-cli)). |

Optional: Atlassian's official "Atlassian MCP" Claude Code plugin (from `github.com/atlassian/atlassian-mcp-server`) ships the v2 server with skills; the plugin does not need it.

Claude Code's shortcut that creates a worktree from a PR does not work with Bitbucket; create worktrees from the branch instead. Whether the Nx MCP reads Bitbucket pipelines is not confirmed either.

## REST per step

`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/bitbucket.mjs" <command>` reads the workspace and repository from the `origin` remote. Endpoints and scopes checked against Bitbucket's OpenAPI description (`api.bitbucket.org/swagger.json`) on 2026-12-23. Base: `https://api.bitbucket.org/2.0/repositories/{workspace}/{repo_slug}`.

| Step | Command | Request |
|---|---|---|
| 3. Open the PR | `pr-find --source <branch>`, then `pr-create --source <branch> --dest <base> --title <t> --description-file <f>` | `POST /pullrequests` with `title`, `description`, `source.branch.name`, `destination.branch.name` |
| 4. Read the pipeline once | `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/pr-pipeline.mjs" --json`: the head commit's pipeline and steps, its build statuses (Nx Cloud reports there), the failed log command, a Self-Healing proposal from Nx Cloud's PR comment | `GET /pipelines`, `.../steps`, `GET /commit/{commit}/statuses` (scope `read:repository:bitbucket`, checked in the OpenAPI description 2026-12-29), `GET /pullrequests/{id}/comments` |
| 4. Pipelines of the branch | `pipelines --branch <branch>` (compare the commit with the branch head) | `GET /pipelines?target.branch=<branch>&sort=-created_on` |
| 4. Failed step log | `steps <pipeline uuid>`, then `log <pipeline uuid> <step uuid>` | `GET /pipelines/{uuid}/steps`, `GET .../steps/{step}/log` |
| 4. Rerun | `rerun --branch <branch>` (a new pipeline with a new uuid) | `POST /pipelines` with `target` of type `pipeline_ref_target` |
| 4. Stop older runs | `pr-pipeline.mjs` does it on each read once the head commit has a run; by hand `stop <pipeline uuid>` | `POST /pipelines/{uuid}/stopPipeline` (204; 400 when it already finished; scope `write:pipeline:bitbucket`, checked in the OpenAPI description 2026-12-31) |
| 5. Comments | `comments <id>` (inline ones carry file and line) | `GET /pullrequests/{id}/comments` |
| 7. Evidence | `attach.mjs` posts the note as a comment (no files: the API has none on comments) | `POST /pullrequests/{id}/comments` with `content.raw` |
| 8. Merge | `merge <id> --strategy <s> --close-source` (after the person's OK); `<s>` follows `commits.landing`: `squash` for squash, `merge_commit` for single or merge | `POST /pullrequests/{id}/merge` with `merge_strategy` and `close_source_branch` |

## MCP per step

With `gitHost.connection` `mcp:atlassian` and no REST token, the scripts above cannot run; call the v2 tools by name, without a `discover` first (names and inputs as the server listed them on 2026-12-30). Every call takes `workspaceId` and `repoId` (the workspace and repository slugs from `bitbucket.mjs repo`).

| Step | Tool (through) | Inputs |
|---|---|---|
| 3. Find, open the PR | `listBitbucketRepoPullRequests` (`executeRead`), `createBitbucketRepoPullRequest` (`executeWrite`) | `state: "OPEN"`; `title`, `sourceBranch`, `targetBranch`, `description` |
| 4. Pipelines of the branch | `listBitbucketRepoPipelines` (`executeRead`) | `targetBranch`, `sort: "-created_on"`, `pagelen`. A PR pipeline comes back with an empty `target`: tell the runs apart by `build_number` and `created_on`, and the head's by `getBitbucketRepoPipeline` |
| 4. Steps, log | `listBitbucketRepoPipelineSteps`, `getBitbucketRepoPipelineStepLog` (`executeRead`) | `pipelineId` (the build number), `stepUuid`. A long log comes back saved to a file: `bitbucket.mjs tail <that file>` prints its last lines without colour codes |
| 4. Build statuses | `listBitbucketRepoCommitReports` (`executeRead`) | `commitHash` |
| 4. Rerun | `runBitbucketRepoPipeline` (`executeWrite`) | `target` |
| 4. Stop older runs | none: the MCP has no stop tool. With the REST token set, `pr-pipeline.mjs` (or `bitbucket.mjs stop`) does it; without it, the limitation line of `watching-the-pipeline.md` ("Older runs of the branch"), once | |
| 5. Comments | `listBitbucketRepoPullRequestComments` (`executeRead`), `addBitbucketRepoPullRequestComment` (`executeWrite`) | `prId`; `content` |
| 8. Merge | `getBitbucketRepoPullRequestMergeability` (`executeRead`), then `mergeBitbucketRepoPullRequest` (`executeDestructive`, after the OK) | `prId`; `mergeStrategy`, `message` |
| 7. Evidence on Jira | `uploadAttachmentToJiraIssue` (`executeWrite`): phase 1 with `filePath` gives an `uploadCommand` to run; then embed the file in the comment, or phase 2 attaches it (not both) | `issueIdOrKey`, `filePath` |

## Notes

- Bitbucket Pipelines reruns start a new pipeline, so a rerun has a new UUID; follow that one.
- With Nx Cloud, Self-Healing CI supports Bitbucket (Nx's [self-healing page](https://nx.dev/docs/features/ci-features/self-healing-ci.md), read 2026-12-29); `nx fix-ci` goes in `after-script`. Whether Nx Cloud's PR comment on Bitbucket carries the `apply-locally` line is not confirmed: when `pr-pipeline.mjs` finds the comment without an id, read the proposal with the Nx MCP (`ci_information`).

Sources: [Atlassian Rovo MCP with Bitbucket](https://www.atlassian.com/blog/bitbucket/the-atlassian-rovo-mcp-server-now-supports-bitbucket-cloud); [TWG CLI](https://developer.atlassian.com/cloud/twg-cli/surfaces/bitbucket) (2026-03-27) and its [Claude Code plugin](https://claude.com/plugins/atlassian-twg-cli); [Rovo MCP supported tools](https://developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools/) (updated 2026-12-11) and Bitbucket's OpenAPI description, read 2026-12-23.
