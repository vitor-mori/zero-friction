# Issue updates per tracker

Use the connection in `tracker.connection`. Tool names change between server versions: list the server's tools once and use the ones that match these purposes. Tokens come from the plugin options (`ZF_TRACKER_TOKEN`, `ZF_API_USER`); never print them.

## Jira

### Atlassian MCP (Rovo MCP server)

| Purpose | Tool (2026-12) |
|---|---|
| Read the issue | `getJiraIssue`, `listJiraIssueComments`, `listJiraIssueRemoteIssueLinks` |
| Comment | `addOrEditJiraIssueComment` |
| Status | `listJiraIssueTransitions`, then `transitionJiraIssue` with the transition id |
| Link the PR or spec | `createJiraIssueRemoteIssueLink` |
| Assign to the person | `getJiraCurrentUser` for the account id, then `editJiraIssue` with the assignee field |
| Checklist | a comment with the items as a list (Jira has no native task list in comments) |

### REST v3 (Cloud)

Basic auth with the account email and an API token; `https://<site>.atlassian.net/rest/api/3`.

Files (evidence): `POST /issue/<key>/attachments`, multipart field `file`, header `X-Atlassian-Token: no-check`. The Atlassian MCP server has no upload tool (2026), so files need REST: `scripts/evidence/attach.mjs` does it with the tracker token, the account email and `tracker.url`.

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
