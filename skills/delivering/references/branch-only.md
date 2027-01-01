# Branch-only mode

For projects that do not connect the git host (`gitHost.mode: "branch-only"` or `gitHost.kind: "none"`). There is no PR and no pipeline to watch; the delivery is a `delivery/<id>` branch that a script brings into the base as one change after the person's OK. Steps 1 and 2 of SKILL.md run as written; these steps replace 3 to 8.

`<base>` is the branch the delivery is built on: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/worktree-base.mjs" of delivery/<id>` prints it (the start recorded when the branch was made, then the base set with `worktree-base.mjs set`, then `gitHost.baseBranch`), and the scripts below use it when `--base` is left out. A delivery started from an issue branch (ACME-100) goes back into ACME-100, not into the default branch.

## 1. Assemble the delivery branch

- **run-delivery** already assembled `delivery/<id>`; check that the branch it returned exists.
- **Blocks run outside the workflow:** first `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/assemble-delivery.mjs" <id> --prepare --base <base>`, which creates `delivery/<id>` and makes it the base the blocks' worktrees start from; after the blocks, `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/assemble-delivery.mjs" <id> --branches <block-branch-a>,<block-branch-b> --base <base>`. It stops on the first conflict and names it; resolve it on `delivery/<id>` (ask the person when the conflict is between two blocks' intents) and run it again.
- **Small request in the session:** the work is already on its own branch; nothing to assemble.

Verify: `git log --oneline <base>..delivery/<id>` shows the work of every block.

## 2. Checks on the assembled branch

Run `commands.affectedChecks` and `commands.affectedTests` of each file's project (`node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>`) on the files from `git diff --name-only <base>...delivery/<id>`, because merging blocks can break what passed in each alone. Without a pipeline, the full suite runs nowhere else: if the project has no CI on the base branch, run every item of `commands.fullCheck` (`config.mjs get commands.fullCheck`) yourself before the OK message for medium and large deliveries, and report each failing item by its `name`. Running checks is never a question to the person.

## 3. Preview the integration

`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/integrate.mjs" delivery/<id> --base <base> --message "<commit message>"`

Without `--confirm` it only prints what it would do: only the delivery's own commits (after its recorded start, so a base amended meanwhile does not come back) and, with `commits.landing: "single"` and a base that is a branch of its own with its commit, `amend` (the delivery folds into that one commit; its message is kept unless `--message` is given) instead of `commit`. It changes the base where it is checked out, its own worktree included. The commit message is the PR title and body you would have written (SKILL.md step 3), in the project's commit convention (`writing-commit-messages`) and in `languages.release`; check it with `commit-convention.mjs check` before `--confirm`.

## 4. Ask for the OK

One message, as SKILL.md step 6 says (for a visible change, the running servers and the "Manual test" list), with the branch in place of the PR: what changes in one or two lines, the preview from step 3, the History rows that will be added, the evidence files and where they will be attached, and numbered questions only when needed. The integration waits for the OK because it changes the shared branch.

## 5. History, close the plan, integrate

After the OK:

1. SKILL.md step 7 on `delivery/<id>`: evidence attached (to the tracker issue; with no tracker there is no PR, so say in one line that the local evidence goes away with the plan unless `paths.evidence` keeps it), `close-plan.mjs <id> --json`, History rows into the specs, commit.
2. If the base moved, rebase `delivery/<id>` on it and run step 2 again.
3. `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/integrate.mjs" delivery/<id> --base <base> --message "<commit message>" --confirm`. It refuses while the branch's worktree has uncommitted or untracked files, then removes that worktree and the branch. A worktree it keeps is named with the reason: fix that, then SKILL.md step 9 removes it.
4. integrate.mjs never pushes. Push the base only when the OK covered pushing (ask in step 4 when unsure).

Verify: `git log <base> -1` is one squash commit with the message, or, after an `amend`, the base still has one commit of its own (`commit.mjs count` from its checkout); `git branch --list delivery/<id>` prints nothing. An amended base that was published needs `push.mjs --force` from its checkout, only when the OK covered pushing.

Then SKILL.md step 9 (worktrees and local branches).
