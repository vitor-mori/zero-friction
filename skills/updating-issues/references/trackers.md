# Issue updates per tracker

Use the connection in `tracker.connection`. Tool names change between server versions: list the server's tools once and use the ones that match these purposes. Tokens come from the plugin options (the file in `ZF_OPTIONS_FILE`; `ZF_TRACKER_TOKEN` and `ZF_API_USER` in the shell only for a REST connection); never print them. A self-hosted Jira gets the token only when the person sets `tracker.url` in their own user file (`config.mjs set tracker.url <https url> --user`).

## Jira

### Atlassian MCP (Rovo MCP server)

Endpoint `https://mcp.atlassian.com/v2/mcp` (Atlassian switches v1 connections to v2 on 2027-03-01, and OAuth users log in again; `addons.mjs plan` moves a v1 server now). Auth: OAuth 2.1, or a header documented for v2: `Authorization: Basic base64(email:api_token)` or `Authorization: Bearer <service account key>`, once an org admin turns on API-token auth; the `delete_jira` and `manage_jira` groups are OAuth-only. In v2 only the primary tools appear by name (`getJiraIssue`, `editJiraIssue`, `transitionJiraIssue`, `addOrEditJiraIssueComment`, `listJiraIssueComments`, `createJiraIssue`, `searchJiraIssuesUsingJql`); the others are found with `discover` (describe the goal) and run with `executeRead` or `executeWrite` (or `executeDestructive`) and the operation name. A server added with `?tools=all` lists them all by name.

| Purpose | Operation (v2, 2026-12) |
|---|---|
| Read the issue | `getJiraIssue`, `listJiraIssueComments`, `listJiraIssueRemoteIssueLinks`; `downloadJiraIssueAttachment` for a file the issue holds |
| Comment | `addOrEditJiraIssueComment` |
| Status | `listJiraIssueTransitions`, then `transitionJiraIssue` with the transition id |
| Link the PR or spec | `createJiraIssueRemoteIssueLink` |
| Assign to the person | `getJiraCurrentUser` for the account id, then `editJiraIssue` with the assignee field |
| Attach a file | `uploadAttachmentToJiraIssue` in the `write_jira` group (v2 only; attaches a local file, but its schema was not confirmed: read it first, and keep REST as the tested path) |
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
| Files | `gh issue comment <n> --body-file <file> --attach <image or video>` (gh 2.99.0+, also on `gh issue create` and `edit` and on `gh pr create`, `edit` and `comment`; images and GIFs up to 10 MB, videos up to 10 MB on free plans and 100 MB on paid ones; checked 2026-12-23) | no upload endpoint |

Write comment bodies to a file and pass `--body-file`, so quotes and newlines survive the shell.

## Linear

The official MCP server, `https://mcp.linear.app/mcp` (`/mcp/readonly` for reads only; the `/sse` endpoint is gone), reads issues, comments and changes state. Add it with `claude mcp add --transport http linear-server https://mcp.linear.app/mcp`; it logs in with OAuth 2.1, or takes `Authorization: Bearer <API key>`. A branch name with the key links the PR when the GitHub integration is on. Checked against [Linear MCP](https://linear.app/docs/mcp) on 2026-12-23.

## GitLab

`glab issue view|note|update` or REST `/projects/:id/issues/:iid/notes`; `Closes #n` in the merge request description closes the issue on merge.
