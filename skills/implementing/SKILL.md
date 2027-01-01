---
name: implementing
description: Implements a small request directly in the main session (branch, edit, affected tests, History line) and picks where it is validated (story, playground or both). Use for a single small request or small bug (any file count), or when the person wants to follow each step instead of run-delivery. Not for medium or large deliveries (run-delivery), reviewing (reviewing), or opening the PR (delivering).
---

# Implementing

The in-session path for small work. Medium and large work runs in the `implementer` agent inside run-delivery, which follows the same rules from its own file; this skill is what the main session does when the work is small enough that a workflow would cost more than it saves.

## 1. Prepare

1. Create a branch from `gitHost.baseBranch` named for the change (`fix/button-default-color`), unless the person is already on a working branch for it. When a base is set (`worktree-base.mjs of` prints another branch, such as ACME-100), start from that one and run `worktree-base.mjs record <it>`, so commits count from it.
2. Load the stack skills: for each file you will touch, `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` prints its project, `stackSkills` and commands; load with the Skill tool each skill it lists. They hold the stack's rules (naming, patterns, test style), so loading them before editing avoids a review round; a skill's "Caveats" section names what this change may walk into (many items rendered at once, a call with no deadline, a query per item), and the change is designed around each one that applies, or the reply says why it does not. When it also prints `outdatedSkills`, the project's copy came from an older pack: read the `pluginCopy` it names for the generic part, trust the installed packages over both, and offer the refresh once (the session start names the command).
3. Climb the reuse ladder (base rule 2) using the map `handling-requests` already made. A piece of UI the project's component library already has (a chip, a menu, a picker, a list) is used, not drawn again. When it does not cover the case, `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/component-home.mjs" <package or tag>` says where it lives, and that decides the next step: in this workspace, ask in one question whether it should grow (a new input, a variant), with your recommendation, and draw no copy meanwhile; in another repository of the organization or an outside package, use it as it is and draft an issue for what is missing, filed only on the person's yes. The exit gate names classes that read like a library component (`checks/reinvented.mjs`). When the `composing-screens` pack is installed, its "Compose from what exists" has the detail.
4. A new file of a known shape (component, service, endpoint, page, script) comes from the project's generator: load `generating-code`. The write hook stops a hand-written file in a path a registered generator creates.
5. Every new unit (a component, service, provider, format, mask) gets a folder of its own, nested by context, even when the files beside it are loose: one more loose file makes the next move harder. A generator usually does this; check what it made. In Java a folder is a package, so a split into folders must not make anything more visible: when the only way is to make a type or method public, ask first.

## 2. Tests: which ones

| Change | Test |
|---|---|
| Bug | A test that reproduces the bug, run and seen failing, then the fix |
| Pure, complex code (calculation, parser, rules with many states) | TDD: test first |
| New component behavior | Tests of the public contract, preferably in the `play` of the full story |
| Visual-only change | Story and visual check, no new test |
| Refactor without behavior change | The tests that already exist |

Outside the TDD cases, write the test after the code; the questions and research already caught what TDD would. A small request that changes only a color writes no test.

## 3. Edit

When the change adds or reshapes a reusable UI component (a design system or component library), read [references/ui-components.md](references/ui-components.md) first.

Edit the files with Edit or Write, not with shell scripts (`node -e`, a heredoc, `sed -i`): the hook below sees only what those tools write, so a scripted edit skips format and lint. The PostToolUse hook formats and lints each edited file with `commands.formatFile` and `commands.lintFile` of that file's project; a lint failure comes back as an error to fix in the same turn. Fix the cause; do not disable a rule to pass.

## 4. Run what the change reaches

Run the `commands.affectedTests` of each changed file's project (from `config.mjs for <file>`) with `{files}` set to that project's changed files. Never the full suite: the pipeline runs it. When the change reaches code indirectly (dependency injection, templates, a shared style), include those files in `{files}`.

At the end of the turn the Stop hook runs `commands.affectedChecks` of each changed file's project and returns any failure; fix it before handing off. A failure in a project the change does not touch is not a licence to edit that project: find whether the change caused it (a shared config such as `nx.json` widens what the check reaches) or it fails without it (only in this checkout, for one); fix the first, and for the second leave the project alone, say what fails in the report and ask. When the person answers that it stays out of this work (they will fix it apart), record their decision with `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who>"`: the gate then accepts exactly those error lines, in that check, for 14 days (30 at most), says once that they still fail, and blocks any other error. Never record one without their answer; `known-failures.mjs list` shows the records and `remove <id>` drops one when it is fixed. When the checks pass, it also shows once any block of your change that repeats code elsewhere: reuse what exists, extract it when this is the third copy of code that changes for the same reason, or say in one line of the report why the copies stay apart.

Verify: the test command's output shows the affected tests ran and passed; quote the count in one line only if the person will want it.

## 5. Where to validate

Decide from the files and `ui.playgrounds` (`config.mjs get ui.playgrounds`):

- **Story:** a component's look or behavior in isolation. `checking-ui` opens it, takes the screenshot and gives the direct link.
- **Playground:** what only shows in a running application (the shell, navigation between routes, module federation, web components). The config's `ui.playgrounds` says which playground covers what; there, the proof is an e2e test plus the link to the screen.
- **Both:** a component change whose effect also depends on the app around it.
- **Link only:** only a token value changed (a default color). No screenshot: end the report with the story link for the person to look (`checking-ui`, "When it runs").
- **Neither:** no visual change.

When something else visual changed, show the screenshot and link and ask the person to look; that is the small path's only validation.

## 6. Record and hand off

1. `writing-specs`: one row in the History of the subject spec when behavior, API or a visual default changed. No new spec for a small change.
2. Public API changed in a library project (`project.type` from `config.mjs for <file>`): `writing-changelogs` (the breaking-change OK was already given in `handling-requests`).
3. Tracker issue (the request came from one, or the branch or plan has its key): the `implemented` event of `updating-issues`, usually a comment with what was done, proposed in the report or posted, as `issueUpdates` says.
4. The records the change owes beyond the code: `records.mjs`, as `delivering` step 1 says.
5. `delivering`: commit (message in the project's convention, `writing-commit-messages`), PR or delivery branch.

## Examples

1. "Change the button's default color to `primary-600`." → Branch, one style edit, hook lints it, affected tests run, History row in the button spec, `delivering`. Acceptance: no new test, no worktree, no plan, no reviewer agent, no screenshot, and the report ends with the button story's link.
2. "The total shows NaN when the cart is empty." → Test reproducing NaN fails, fix, test passes, affected tests run. Acceptance: the failing test exists before the fix in the session.
3. "Rename the dashboard route label." with a playground covering navigation → Edit, affected tests, `checking-ui` on the playground with the link. Acceptance: validation link points to the playground, not to a story.

## Maintenance

- Sources: `dev/SPEC.md` sections "Testes", "Validação visual e playgrounds", "Travas por hook"; `agents/implementer.md`.
- Date: 2026-12-13; outdated stack copies, edits through Edit or Write, and failures outside the change added 2026-12-24.
- Known limits: the main checkout is not write-protected for the main session (`protectMainCheckout` only applies to the implementer agent), so the branch in step 1 is what keeps the base branch clean.
