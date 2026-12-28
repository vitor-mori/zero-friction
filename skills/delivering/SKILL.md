---
name: delivering
description: Takes a finished delivery to the base branch — checks, pull request, pipeline fixes, review comments, merge after an OK. Use when a delivery's checks pass, run-delivery returns with a PR, or the person says "open the PR", "ship it", "merge", "the pipeline failed" or "answer the review comments". Not for reviewing someone else's PR (reviewing), the changelog (writing-changelogs), planning or implementing (planning-deliveries, implementing), or pipeline speed (tuning-pipelines).
---

# Delivering

One delivery becomes one PR, or one `delivery/<id>` branch in branch-only mode, and this skill follows it until it is merged and its plan is closed. Read the settings with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get <key>`: `gitHost`, `tracker`, `deliveriesInGit`, `languages`, `paths.evidence`.

Load the reference for the host before the first host call; it has the exact commands for each step below:

- `gitHost.mode: "branch-only"` or `gitHost.kind: "none"` → [references/branch-only.md](references/branch-only.md) (replaces steps 3 to 8)
- `github` → [references/github.md](references/github.md)
- `gitlab` → [references/gitlab.md](references/gitlab.md)
- `bitbucket` → [references/bitbucket.md](references/bitbucket.md)

## Where to start

- **run-delivery returned `done` with a PR:** the workflow already ran the checks and the review and opened the PR. Start at step 4.
- **run-delivery returned `ready-for-evidence`** (pr mode, stopped before the PR because `ready.mjs` reported something missing): make each missing item, run `ready.mjs <id>` until it exits 0, then go through steps 1 to 3, which open the PR. The workflow already ran the checks and the review.
- **A small request finished in the session:** start at step 1. There is no plan folder, and the History row is already in the spec (`writing-specs`), so step 2 is only `close-plan.mjs --check` and step 7 is skipped.
- **`<base>` below** is the branch the delivery was built on and goes back to: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/worktree-base.mjs" of <branch>` prints it. A delivery started from another delivery's branch (for example a version upgrade still under review) opens its PR against that branch, not against `gitHost.baseBranch`; the PR body says so in its first line.
- **Continuing after a pause:** read `.zero-friction/deliveries/<id>/plan.md` and the PR's current state (pipeline, comments, mergeability) before doing anything. They say where it stopped; do not ask the person to recap.

## 1. Checks pass

The Stop hook already ran `commands.affectedChecks` of each changed file's project. When it accepted a known failure (`known-failures.mjs list`), the PR description and the report say in one line which check still fails, why it was accepted and until when, so the reviewer and the pipeline are not surprised. Before pushing, take the files from `git diff --name-only origin/<base>...HEAD`, read each one's project commands with `config.mjs for <file>`, and run each project's `commands.affectedTests` with its files. Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/full-check.mjs"` when the project lists `commands.fullCheck`: it runs every item, never a list picked by hand, reports each by its `name`, and records the pass for this tree, which `push.mjs` asks for (`fullCheckBeforePush`). A check that fails on a file the branch also changed is the branch's until `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/on-base.mjs" "<command>"` shows it failing on the base too; "the line is on the base" is not proof. A step a decision record or spec requires (`checks/gates.mjs check`) is done and agreed before the commit, not after the push.

If any block file or the session reported `Public API changed: yes`, check what `handling-requests` section 4 asks of a break: the person's OK recorded in the plan or the conversation and, in a library, the changelog entry with migration steps. Either missing → stop and get it first.

Then the records the change owes: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/records.mjs"` lists, for the changed files, the subject spec's History (in zero-friction's format and in the spec formats the project already keeps, such as OpenSpec or Spec Kit), a decision record for a tool or workspace decision, the changelog the project uses, the consumers' migration buffer (`CHANGES.md`), a library's usage skill, the release summary (written at release, not now) and stack skills that name a changed file. Each `missing` item is written now (`writing-specs`, `recording-decisions`, `writing-changelogs`, `authoring-skills`) or gets one line in the report saying why this change does not need it; each `check` item is read and updated only when its text no longer holds. A decision record waits for the person's yes when nobody asked for it (`recording-decisions`, "Who records it, and when").

For a delivery with a plan folder, `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ready.mjs" <id>` must exit 0 before the push: the plan's items done, decisions recorded, blocks done, the final review recorded, and the files and evidence complete. `push.mjs` holds a branch that carries a delivery that is not ready; `--wip` is only for a work-in-progress push the person asked for (to go on from another machine), said in the report.

Verify: every command exits 0 on the current `HEAD`, and `records.mjs` shows no `missing` item without its line in the report.

## 2. Plan folder out of the branch

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/close-plan.mjs" --check`. Exit 1 means a delivery folder is still committed or staged. With `deliveriesInGit: true` that is expected; untrack the folder in a last commit and keep the local copy, which step 7 still reads:

```bash
git rm -r --cached .zero-friction/deliveries/<id>
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit.mjs" --file <message file>
```

The message follows `writing-commit-messages`; with `commits.landing: "single"` the script amends the branch's one commit instead of adding one. It counts the branch's commits from where the branch started (recorded when the plugin made it), so a worktree started from an issue branch (DEV-1006) never amends that branch's commit; for a branch made by hand, `worktree-base.mjs record <base branch>` first.

Verify: `--check` exits 0. Then avoid `git add -A` for the rest of the delivery, which would stage the folder again.

## 3. Push and open the PR

Push with `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/push.mjs"`, never with `git push` directly: it holds the branch while one of its checks fails, each with the fix to run (push.mjs lists every check it holds); it publishes the branch under its remote name (`worktree.branchPrefix` taken off, `worktree.remotePrefix` put on) and runs the project's own push command when `gitHost.push` is set. After an amend or a squash pass `--force`, which pushes with a lease and stops when someone else pushed meanwhile (exit 3: fetch and look before anything else). Then open the PR from that branch (`delivery/<id>`, or the branch the small request was made on) against `<base>` (see "Where to start"). Title and body are written for people, in `languages.release`:

- **Title:** what changes in a few words, in the project's commit convention (`writing-commit-messages`), because with squash merges the title becomes the commit the changelog tools read: `feat(text-field): outline border on form fields` with the key where `commits.issueKey` says, or "PRT-123 Outline border on form fields" when the convention is `none`. Check it with `commit-convention.mjs check`. With `commits.landing: "single"`, the branch's one commit carries that message and the title repeats its first line.
- **Body:** what changes and why (two to four sentences, from the plan's State summary or the session); the specs touched, as links; the checks that ran; evidence (attached in step 7, or the link to the kept files when `paths.evidence` is set); a "Breaking changes" section only when something breaks, with who is affected and a link to the changelog entry; a "Left out" line only when something was left out.
- **Issue key:** match `tracker.issuePattern` against the plan title, the branch name and the commits. No match → no key; an invented key links the wrong issue. With GitHub Issues as the tracker, `Closes #<n>` in the body links the issue and closes it on merge.

Verify: the host returns the PR URL. Keep it for the rest of the delivery. With a tracker issue, run the `prOpened` event of `updating-issues` (link the PR, move the status, as the project chose); in mode ask, its proposal goes in the step 6 message.

## 4. Watch the pipeline

Wait for the pipeline of the PR's head commit. Compare the commit SHA of the run with the branch head, because a green run of an older commit proves nothing. Send the person nothing while it runs (base rule 7).

When it fails, read the failing job's log and classify the failure before touching code:

| Class | Signs | What to do |
|---|---|---|
| Flaky | timing or order dependent test, a test known to flake, a failure in code the delivery did not touch that passes locally | Rerun the failed jobs once. Same failure again → treat it as code. |
| Infrastructure | runner out of disk or memory, registry or network down, expired credentials, cache service, quota | Rerun once if it looks transient. Otherwise stop and tell the person what failed and who can fix it; a code change will not help. |
| Code | compile, type, lint or test failure in or reachable from the changed files; reproducible locally | Reproduce with the same command locally, fix, run step 1 again, push. |

Up to three fix attempts, counting each pushed fix. Reruns do not count, but each failure gets one rerun at most. After the third failed attempt, stop and report in one message: the failing job, what each attempt changed, your best explanation, and what you recommend.

When the project uses Nx Cloud's self-healing CI, a fix it proposes counts as one attempt; read its diff as you would your own before accepting it.

## 5. Review comments

Read the PR's comments each time you read the pipeline, and once more before asking for the OK. Group them by file or theme, then split:

- **Clear:** unambiguous, inside this delivery's scope, no product decision (a rename, a missing null check, a typo). Apply the group, run step 1, push one commit.
- **Everything else:** questions, disagreement, scope growth, a decision only the person can make. Write a draft reply for each, in the language of the comment.

The person posts the drafts, or tells you to post them. Replies and resolved threads are visible to the team, so they go out on the person's word, not by default.

## 6. Ask for the OK

When the pipeline is green on the head commit and no blocker comment is open, send one message:

- the PR link and what changes in one or two lines;
- for a visible change, the running Storybook and playground links and the plan's "Manual test" list, so the person can try each change before the OK. Start them right before this message with `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" --json` (the playgrounds and Storybook on this checkout's ports, and the services they need, such as the API with its profile; a server already up is kept as it is). Run it with the Bash timeout at 600000 ms, or in the background, and again after any test run that took the dev ports, since that run may have stopped them. It exits 0 once each answers: hand over its URLs. Exit 3 means time ran out with some still `starting` (left running): call it again, or `serve.mjs status`, until they answer. On exit 1, fix what its log tail shows and run it again; name a server that still does not come up, with its log path. Never send the commands to start them: leaving them running is your step;
- the clear comments you applied, and the draft replies;
- the specs that will get a History row, with the text of the row (`close-plan.mjs <id> --dry-run --json` prints it);
- the evidence files and the issue or PR they will be attached to, from `attach.mjs --id <id> --key <issue key> --dry-run --json`, when there are any (attaching is visible to others, so it goes in this OK), and `review.html` to look at them first;
- the tracker actions still waiting for a yes (`prOpened`, and `merged` from `issue-updates.mjs policy --event merged`), with their exact text; build the `merged` comment now, because step 7 deletes the plan it reads from;
- numbered questions only when an answer changes what happens next, each with a recommendation (for example, closing the tracker issue when the merge will not close it).

The merge waits for this OK because it changes the shared branch. An OK the person already gave for this PR (for example, while validating the result in `handling-requests`) counts, as long as nothing but records was pushed since: History rows, and the records `records.mjs` showed missing (spec text, changelog or migration buffer entry, a usage skill line, the spec in another format the project writes), each named in the final report. A decision record nobody asked for, a pipeline fix or applied comments still mean asking again in one line.

## 7. Evidence, History and close the plan (after the OK)

The OK marks the delivery delivered. First share the evidence, because closing the plan deletes the delivery folder and, by default, the evidence in it. `config.mjs get paths.evidence` says where it is (the same `kept` that `collect.mjs --json` returned):

- **Empty, `kept: false`** (default, `.zero-friction/deliveries/<id>/evidence/`): send the files and the note with `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/attach.mjs" --id <id> --key <issue key> --json` to the places in `attachTo` (`tracker`, `pr`, both, or none), in one comment with the files attached. When `issueUpdates` has a `merged` comment, write it to a file and pass `--prepend <file>`, so the issue gets one closing comment with the evidence. Then tell the person in one line that the plan and the local evidence are deleted when the plan closes. Where it reports a target as `manual` (no Jira token, gh older than 2.99, another tracker), the note went or goes as a comment and the files are listed for the person to attach: say so in the same line, before closing.
- **A folder outside the deliveries folder, `kept: true`** (`<paths.evidence>/<id>/`): no warning; link the kept files from the issue or the PR instead of attaching them.

Then, for a delivery with a plan folder, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/close-plan.mjs" <id> --json`. It refuses while items are open or decisions are pending; show what is open and use `--force` only on the person's word. On success it prints the History rows per spec and deletes the folder.

Rows written in step 1, which `records.mjs` asked for, are already there: `close-plan.mjs` marks each `present: true` and says so. Add only the rows it prints as absent, to the History table at the end of its spec (`<paths.specs>/<area>/<subject>/spec.md` for each `area/subject` the plan lists); fill the Issue column with the key. History text follows `languages.specs`. Commit with `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit.mjs" --file <message>` (it amends under `single`) and push with `push.mjs`. The rows land in the same PR, so the base branch never gets a commit outside a PR.

When no row is absent, there is nothing to commit here.

Verify: `git diff origin/<base>...HEAD -- <specs path>` shows exactly one new row per spec listed in the plan, the evidence is attached or linked, and the delivery folder no longer exists.

## 8. Rebase if needed, then merge

If the base moved and the host reports a conflict or requires an up-to-date branch: `git fetch`, `git rebase origin/<base>`, resolve the conflicts, run step 1 again, `push.mjs --force`, and wait for green again (step 4). A conflict in files another open delivery owns is a question for the person, not a guess.

Merge as `commits.landing` says: squash by default, using the checked title and body as the squash message (not the host's default list of commits); `single` or `merge`, a merge commit (under `single` it brings the branch's one commit). The host reference has the flag for each. Delete the remote branch.

Verify: the host shows the PR as merged and `git log origin/<base> -1` is the delivery's commit.

## 9. Clean up

The work is not done while its worktrees are on the disk. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/worktree/wt.mjs" finish <name>` for each worktree of this delivery (its blocks, its delivery branch, the one the session worked in), wherever `worktree.dir` put them: it removes the worktree and deletes its local branch once nothing would be lost (no uncommitted or untracked file, no open plan, the work in its base, on another branch or on a remote), and says what keeps one. The one the session runs in is marked instead and goes at a session start an hour or more later; say so in the report. `wt.mjs finish --all --dry-run` lists every worktree whose work already landed. Then the `merged` event of `updating-issues`: what the person said yes to in step 6, or what the project's mode auto lists; closing the issue when the merge did not close it counts as one of these. No record call, because the plan is closed. Then one line to the person: merged, with the link, and what was done on the issue.

Verify: `wt.mjs finish --all --dry-run` names none of this delivery's worktrees as `would remove`, and each one it keeps has its reason in the report.

## Examples

1. The pipeline fails with `ECONNRESET` while downloading packages from the registry. → Classified as infrastructure, failed jobs rerun once, no code changed, no fix attempt counted. Acceptance: if the rerun fails the same way, one message names the job and says it is not a code problem; no commit is pushed.
2. Pipeline green; two comments: "rename `tmp` to `borderWidth`" and "should this be configurable?". → The rename is applied and pushed, the pipeline is watched again, the question gets a draft reply, then one OK message lists both. Acceptance: nothing is posted on the PR by the skill, and the merge happens only after the OK.
3. `deliveriesInGit: true`, plan DLV-42 with specs `shared/form-field` and `components/select`. → Before the PR, `close-plan.mjs --check` exits 1, the folder is untracked with `git rm -r --cached`, `--check` exits 0. Each spec already got its History row in step 1; after the OK, `close-plan.mjs DLV-42` marks both rows present and deletes the folder, then the merge. Acceptance: no new spec file, no ADR, one PR, and `.zero-friction/deliveries/DLV-42/` is gone.

## Maintenance

- Sources: `dev/SPEC.md` sections "PR por entrega (`delivering`)" and "Plano e estado da entrega"; [Atlassian Rovo MCP with Bitbucket](https://www.atlassian.com/blog/bitbucket/the-atlassian-rovo-mcp-server-now-supports-bitbucket-cloud); [TWG CLI](https://developer.atlassian.com/cloud/twg-cli/surfaces/bitbucket) (2026-03-27) and its [Claude Code plugin](https://claude.com/plugins/atlassian-twg-cli); [Rovo MCP supported tools](https://developer.atlassian.com/cloud/rovo-mcp/guides/supported-tools/) (updated 2026-12-11) and Bitbucket's OpenAPI description, read 2026-12-23; [GitLab MCP server](https://docs.gitlab.com/user/model_context_protocol/mcp_server/) (read 2026-12-23); [gh media in issues and PRs](https://github.blog/changelog/2026-09-01-github-cli-media-in-issues-pull-requests-and-comments) (gh 2.99.0); [Nx self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci); [Nx MCP](https://nx.dev/docs/reference/nx-mcp).
- Date: 2026-12-12; Atlassian MCP v2, TWG CLI, GitLab MCP and gh facts re-checked 2026-12-23; step 9 with `wt.mjs finish` added 2026-12-26, after a dozen integrated worktrees were found left on a machine.
- Known limits: a History row that `close-plan.mjs` prints as absent is committed after the OK, which starts the pipeline once more before the merge. Whether the Nx MCP works with Bitbucket is not confirmed.
