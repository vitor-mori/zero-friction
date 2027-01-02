---
name: implementing
description: Implements a small request directly in the main session (branch, edit, affected tests, History line) and picks where it is validated. Loaded by handling-requests once a request is sized small, or when the person wants to follow each step; not the entry point. Not for sizing a request or medium and large work (handling-requests).
---

# Implementing

The in-session path for small work. Medium and large work runs in the `implementer` agent inside run-delivery, which follows the same rules from its own file; this skill is what the main session does when the work is small enough that a workflow would cost more than it saves.

Not for reviewing (reviewing) or opening the PR (delivering).

## 1. Prepare

1. Create a branch from `gitHost.baseBranch` named for the change (`fix/button-default-color`), unless the person is already on a working branch for it. When a base is set (`worktree-base.mjs of` prints another branch, such as ACME-100), start from that one and run `worktree-base.mjs record <it>`, so commits count from it.
2. Load the stack skills: for each file you will touch, `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` prints its project, `stackSkills` and commands; load with the Skill tool each skill it lists. They hold the stack's rules (naming, patterns, test style), so loading them before editing avoids a review round; a skill's "Caveats" section names what this change may walk into (many items rendered at once, a call with no deadline, a query per item), and the change is designed around each one that applies, or the reply says why it does not. When it also prints `outdatedSkills`, the project's copy came from an older pack: read the `pluginCopy` it names for the generic part, and trust the installed packages over both. The session start already refreshes unedited stack skills in the main checkout; it names the refresh to offer only for a linked worktree or a pack the project edited.
3. Climb the reuse ladder (base rule 2) using the map `handling-requests` already made. A piece of UI the project's component library already has (a chip, a menu, a picker, a list) is used, not drawn again. When it does not cover the case, `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/component-home.mjs" <package or tag>` says where it lives, and that decides the next step: in this workspace, growing it (a new input, a variant) is a public API that gains, which re-sizes the request to medium (`handling-requests` section 3): say the new path line and draw no copy; in another repository of the organization or an outside package, use it as it is and draft an issue for what is missing, filed only on the person's yes. The exit gate names classes that read like a library component (`checks/reinvented.mjs`). When the `composing-screens` pack is installed, its "Compose from what exists" has the detail.
4. A new file of a known shape (component, service, endpoint, page, script) comes from the project's generator: load `generating-code`. The write hook stops a hand-written file in a path a registered generator creates.
5. New units get their folders as the base rules' "Where things live" says, and a split into Java folders keeps visibility (base rule 4); a generator usually makes the folder, so check what it made.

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

Edit the files as base rule 6 says, with Edit or Write, so the hook sees them. The PostToolUse hook formats and lints each edited file with `commands.formatFile` and `commands.lintFile` of that file's project; a lint failure comes back as an error to fix in the same turn. Fix the cause; do not disable a rule to pass.

## 4. Run what the change reaches

`push.mjs` runs the `commands.affectedTests` of each changed file's project on HEAD's tree and records the pass, or asks for the full check where the affected ones do not reach (`delivering` step 1), so they are not run by hand first. Run a test yourself only while iterating on one that fails or that you just wrote (the bug's reproduction, a new contract test). Never the full suite: the pipeline runs it.

At the end of the turn the Stop hook runs `commands.affectedChecks` of each changed file's project and returns any failure; fix it before handing off. A failure in a project the change does not touch is not a licence to edit that project: find whether the change caused it (a shared config such as `nx.json` widens what the check reaches) or it fails without it (only in this checkout, for one); fix the first, and for the second leave the project alone, say what fails in the report and ask. When the person answers that it stays out of this work (they will fix it apart), record their decision with `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/known-failures.mjs" add --reason "<their reason>" --by "<who>"`: the gate then accepts exactly those error lines, in that check, for 14 days (30 at most), says once that they still fail, and blocks any other error. Never record one without their answer; `known-failures.mjs list` shows the records and `remove <id>` drops one when it is fixed. When the checks pass, it also shows once any block of your change that repeats code elsewhere: reuse what exists, extract it on the third copy (`extracting-generators`), or say in one line of the report why the copies stay apart.

Verify: `push.mjs` lists the affected tests under `verified`, or `full-check.mjs` passed where `push.mjs --dry-run` asked for the full check; quote the count in one line only if the person will want it.

## 5. Where to validate

Decide from the files and `ui.playgrounds` (`config.mjs get ui.playgrounds`):

- **Story:** a component's look or behavior in isolation. `checking-ui` opens it, takes the screenshot and gives the direct link.
- **Playground:** what only shows in a running application (the shell, navigation between routes, module federation, web components). The config's `ui.playgrounds` says which playground covers what; there, the proof is an e2e test plus the link to the screen.
- **Both:** a component change whose effect also depends on the app around it.
- **Link only:** one value changed, as `capturing-evidence` "What to show" defines it (a default color). No screenshot: end the report with the story link for the person to look.
- **Neither:** no visual change.

When something else visual changed, show the screenshot (one for one component's look, same table) and link and ask the person to look; that is the small path's only validation.

## 6. Record and hand off

1. `writing-specs`: one row in the History of the subject spec when the behaviour, the API, the build or a default changed; an internal refactor writes none. No new spec for a small change.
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
- Known limits: the main checkout is not write-protected for the main session (`protectMainCheckout` only applies to the implementer agent), so the branch in step 1 is what keeps the base branch clean.
