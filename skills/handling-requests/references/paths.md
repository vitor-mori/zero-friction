# Paths per size

## Contents

- [The path line](#the-path-line)
- [Small](#small)
- [Bug](#bug)
- [Medium](#medium)
- [Large](#large)
- [Batch of small requests](#batch-of-small-requests)
- [Optional steps and when they run](#optional-steps-and-when-they-run)
- [Checks before the PR](#checks-before-the-pr)

Each step names the skill that does it. A step that is not listed for a size does not run.

## The path line

- Small: "Treating this as small: edit, lint, affected tests, one History line in the button spec, PR."
- Bug: "Treating this as a small bug: test that reproduces it, fix, affected tests, PR."
- Medium: "Treating this as medium: 2 questions, update the text field spec, a short plan, implementation outside this chat, PR."
- Large: "Treating this as large: research, questions, 3 specs and a decision record, a plan in 3 parts that run in parallel, PR."

## Small

Runs in the main session, with no plan, no worktree and no reviewer.

1. Show the path line.
2. `implementing`: create the branch, edit, let the PostToolUse hook lint and format each edited file, run `commands.affectedTests` of each changed file's project (`config.mjs for <file>`) on the changed files.
3. If something visual changed, the evidence is what `capturing-evidence` "What to show" gives for it: the story link alone for one value, one screenshot for one component's look (no manual test list, video or servers left running unless the person asks), the full set otherwise; `checking-ui` takes the shot and gives the direct link. An open delivery in the checkout does not ask the small change for its own evidence set.
4. `writing-specs`: one row in the History table of the existing subject spec, only if the behaviour, the API, the build or a default changed; an internal refactor writes none. If no spec exists for the subject, write none; a small change does not justify describing a whole subject.
5. If a public API changed in a library project (`project.type` from `config.mjs for <file>`): `writing-changelogs`.
6. `delivering`: PR (or the delivery branch in branch-only mode).

A change only to agent tooling or plugin state (`.claude/`, `.codex/`, `.gemini/`, `.cursor/`, `AGENTS.md`, `CLAUDE.md`, `.zero-friction/`, and `paths.unchecked`) skips the tests of step 2 and steps 3 to 5: no tests, screenshot, spec or changelog, and no new full check (`full-check.mjs` and `push.mjs` keep the branch's last pass). Read the diff once before the commit.

Verify: `git status` shows only code files, the spec's History row and, if any, the changelog entry.

Two small cases that look bigger:

- "Put a max-width of 320px on the tree" while a delivery is open in the checkout: edit the tree's scss, the affected checks, one screenshot. No manual test list, video, servers or second review; the delivery's own evidence is named once as its open work.
- "Raise `parallel` from 3 to 4 in `nx.json`": a one-key config tweak, small with the checks `push.mjs --dry-run` names. A new plugin, target or dependency in `nx.json` is medium.

## Bug

Same as its size, with one change at the start: write a test that fails because of the bug, run it and see it fail, then fix and see it pass. When the cause is clear, it is small; when finding the cause needs research or a decision, it is medium. The History row says what was wrong and why.

## Medium

1. `researching` in the code (Explore agent and codegraph). Web only if the case calls for it.
2. `asking-questions`: short, only what changes the result. Skip when nothing qualifies.
3. Breaking change, if any: SKILL.md section 4.
4. `writing-specs`: edit the subject spec (or create it, describing what the subject does today).
5. `planning-deliveries`: plan, usually one block.
6. run-delivery, or implementer agents from this session (SKILL.md, "Main session or run-delivery"): implementer in its worktree, checks, one reviewer with the 4 lenses, one fix round, PR.
7. On return: section 7 of SKILL.md. Validation by the person.
8. `delivering` after the OK: merge, History, close the plan.

## Large

1. `researching` in the code and on the web (`researcher` agent).
2. `asking-questions`: complete, in rounds, each round's questions at once.
3. Breaking change, if any: SKILL.md section 4.
4. `writing-specs` for every affected subject; a rule that now applies to several subjects moves to `shared/<thing>/spec.md`.
5. `recording-decisions` only when the decision changes how several subjects are done.
6. `planning-deliveries`: blocks that declare files, interfaces and dependencies; parallel only where they do not cross.
7. run-delivery or implementer agents, as in medium; with the workflow, `parallelReview: true` if a public API changes.
8. On return, validation, `delivering`, as in medium.

## Batch of small requests

When two or more small requests arrive together and each touches more than code (the rule of where they run is in SKILL.md, "Main session or run-delivery"):

1. `planning-deliveries`: one delivery, one block per request, `Depends on: none` unless two touch the same files (then chain them or merge them into one block).
2. One implementer per request in parallel, in run-delivery or from this session; checks and review run once at the end of the batch.
3. One PR for the batch.

Small requests that each touch only one or two code files run one after another in the main session, in the order given.

## Optional steps and when they run

| Step | Runs when |
|---|---|
| Questions | there is a decision only the person can make |
| Spec edit | behavior or API changes (small: History row only) |
| Stories (`writing-stories`) | new component, new variant, or API changed; in small and medium only if the visual changed |
| Visual check (`checking-ui`) | a visual change beyond one token |
| Person validates | there is something to see (small: only if visual changed) |
| New or changed tests | a rule changed, not only the look; always for large |
| Tests run | always, only what the change reaches (`commands.affectedTests`) |
| Usage skill and changelog | users of a library project have to do something differently |
| CI | always, the affected part, through the PR pipeline |

## Checks before the PR

- `commands.affectedChecks` of each changed file's project passed (the Stop hook runs them; a failure comes back as an error to fix).
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/close-plan.mjs" --check` exits 0, so no delivery folder is committed or staged.
- `records.mjs` shows no `missing` record that the report does not explain (`delivering` step 1); every size, the small one included.
- Medium and large: the reviewer's blockers are fixed.
