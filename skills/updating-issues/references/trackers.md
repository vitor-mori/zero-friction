# Issue updates per tracker

Use the connection in `tracker.connection`. Tool names change between server versions: list the server's tools once and use the ones that match these purposes. Tokens come from the plugin options (`ZF_TRACKER_TOKEN`, `ZF_API_USER`); never print them.

## Jira

### Atlassian MCP (Rovo MCP server)

Endpoint `https://mcp.atlassian.com/v2/mcp` (the v1 endpoints stop in March 2027; `addons.mjs plan` moves a v1 server). In v2 only the primary tools appear by name (`getJiraIssue`, `editJiraIssue`, `transitionJiraIssue`, `addOrEditJiraIssueComment`, `createJiraIssue`, `searchJiraIssuesUsingJql`); the others are found with `discover` (describe the goal) and run with `executeRead` or `executeWrite` and the operation name. A server added with `?tools=all` lists them all by name.

| Purpose | Operation (v2, 2026-12) |
|---|---|
| Read the issue | `getJiraIssue`, `listJiraIssueComments`, `listJiraIssueRemoteIssueLinks` |
| Comment | `addOrEditJiraIssueComment` |
| Status | `listJiraIssueTransitions`, then `transitionJiraIssue` with the transition id |
| Link the PR or spec | `createJiraIssueRemoteIssueLink` |
| Assign to the person | `getJiraCurrentUser` for the account id, then `editJiraIssue` with the assignee field |
| Attach a file | `uploadAttachmentToJiraIssue` (v2 only; how it takes the file was not checked: read its schema first) |
| Checklist | a comment with the items as a list (Jira has no native task list in comments) |

A v1 server (`/v1/sse`, `/v1/mcp`) had these as plain tools and no upload. When a name is missing, `discover` it before falling back.

### REST v3 (Cloud)

Basic auth with the account email and an API token; `https://<site>.atlassian.net/rest/api/3`.

Files (evidence): `POST /issue/<key>/attachments`, multipart field `file`, header `X-Atlassian-Token: no-check`. `scripts/evidence/attach.mjs` does it with the tracker token, the account email and `tracker.url`; without the token it hands the upload to the Atlassian MCP v2 (`uploadAttachmentToJiraIssue`) when the server lists it.

| Purpose | Call |
|---|---|
| Read | `GET /issue/{key}?fields=summary,description,status,assignee,comment,issuelinks,attachment` |
| Comment | `POST /issue/{key}/comment` with the body in Atlassian Document Format (v3 does not take plain text or wiki markup; `/rest/api/2/issue/{key}/comment` takes a plain `body` string) |
| Status | `GET /issue/{key}/transitions`, then `POST /issue/{key}/transitions` with `{"transition":{"id":"<id>"}}` |
| Link | `POST /issue/{key}/remotelink` with `{"object":{"url":"<pr url>","title":"<title>"}}` |
| Assign | `GET /myself` for `accountId`, then `PUT /issue/{key}/assignee` with `{"accountId":"..."}` |

Minimal ADF comment: `{"body":{"type":"doc","version":1,"content":[{"type":"paragraph","content":[{"type":"text","text":"..."}]}]}}`; a list is a `bulletList` of `listItem`s, each holding a paragraph.

### Smart commits and the development panel

With the Jira app for Bitbucket or GitHub installed, a branch, commit or PR title that holds the key already links them in the issue's development panel, so `link` can be skipped when the panel shows them. Smart commits (`PRT-130 #comment text`, `PRT-130 #in-progress`) only work when the repository is linked and the committer's email matches one Jira user; they act when the commit reaches the linked repository, which is too early for "after the PR is merged". Use them only if the project already does.

## GitHub Issues

| Purpose | `gh` | REST |
|---|---|---|
| Read | `gh issue view <n> --json title,body,comments,labels,state,assignees` | `GET /repos/{o}/{r}/issues/{n}` and `/comments` |
| Comment | `gh issue comment <n> --body-file <file>` | `POST /repos/{o}/{r}/issues/{n}/comments` |
| Assign | `gh issue edit <n> --add-assignee @me` | `POST /repos/{o}/{r}/issues/{n}/assignees` |
| Status | a label (`gh issue edit <n> --add-label "in progress"`), `gh issue close <n>`, or a GitHub Projects field when the project uses one (`gh project item-edit`, needs the project and field ids) | labels and `PATCH .../issues/{n}` with `state` |
| Link | `Closes #<n>` (or `Fixes`, `Resolves`) in the PR description links the PR and closes the issue when it merges into the default branch; `Refs #<n>` links without closing | same |
| Checklist | a comment with `- [ ]` items | same |
| Files | `gh issue comment <n> --body-file <file> --attach <image or video>` (gh 2.99+; also `gh pr comment`; images and videos only, videos up to 10 MB on free plans and 100 MB on paid ones) | no upload endpoint |

Write comment bodies to a file and pass `--body-file`, so quotes and newlines survive the shell.

## Linear

The official MCP server (`mcp.linear.app`) reads issues, comments and changes state; a branch name with the key links the PR when the GitHub integration is on.

## GitLab

`glab issue view|note|update` or REST `/projects/:id/issues/:iid/notes`; `Closes #n` in the merge request description closes the issue on merge.
