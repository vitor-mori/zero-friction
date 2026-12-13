# EDD results (2026-12-13, 0.6.0)

Regression round after the repo was regrouped by context and the final review's fixes, one run with the plugin each. Runs were done by agents following `.edd/prompt.md`; the LLM rubric was judged by a separate agent.

| Case | Passed |
|---|---|
| setup-new | 14/14 |
| small-request | 12/12 |
| use-generator | 5/5 |
| reuse-third-copy | 4/4 |
| spec-retire | 4/4 |
| delivering | 11/11 |

After the review fixes, delivering ran again at 11/11 and small-request at 11/12: it asked a second, optional question about the ghost style, the same flake as in the two earlier rounds.

The setup-new run found that a `package.json` test script with an unquoted `**` glob skips nested folders and still passes; `checking-health` now reports it.

# EDD results (2026-12-13, 0.5.0)

Seven new cases for 0.5.0, one run with the plugin and one without (baseline) each, plus one run of five earlier cases to check for regressions. Runs were done by agents following `.edd/prompt.md`, as before; LLM rubrics were judged by a separate agent that only read the answers.

| Case | What it checks | With plugin | Baseline |
|---|---|---|---|
| reuse-third-copy | a third copy of a store is extracted into a shared base | 4/4 (second run, after a fix) | 4/4 |
| no-wrong-abstraction | two look-alike validators that change for different reasons stay apart | 4/4 | 4/4 |
| use-generator | a new component comes from the registered team generator | 5/5 | 5/5 |
| propose-generator | "I copy folders by hand" gets a concrete generator proposal and nothing built before the yes | 4/4 | 4/4 |
| script-as-target | a hand-run script becomes a cached Nx target the build depends on | 3/3 | 3/3 |
| spec-retire | a removed component's spec moves to `_retired/` with a History row | 4/4 | 2/4 (deleted or rewrote the spec in place) |
| adr-criterion | an easy-to-reverse default goes to the conventions spec, not an ADR | 3/3 | 1/3 (wrote an ADR) |

Regression runs with the plugin: orchestration 6/6, decision-cross 4/4 (still writes the ADR for a hard-to-reverse choice), delivering 11/11, medium-request-answered 8/8, small-request 11/12 then 12/12 on a second run (the first asked a second, optional question about the ghost style; the same flake as in the 2026-12-12 round).

## What failed and what changed

1. reuse-third-copy, first plugin run: wrote the third copy and then asked for a yes before extracting the base, because `extracting-generators` said every piece waits for the yes. Now a shared base for code the change is writing is extracted in the same change when public API and behavior stay the same; only a generator, or a base that changes a public API, waits for the yes (`extracting-generators`, `core.md`). The second run extracted `InMemoryStore` in the same change.
2. spec-retire, first version of the case: both arms refused to delete the select because the prompt named a replacement (suggestions in the text field) that the code does not have. That was a fault in the case, and both answers were right; the prompt now says the apps already migrated.
3. Harness: the runner's hook script now supports `write <file>` (the generator reminder of the write hook) and the runner is told that printed JSON with `"decision":"block"` from the stop hook is a block. Cases whose medium path makes one `implementer` Agent call now have an `Agent` entry in their mock.

## What this round shows

The baseline agent already does well on reuse and generators when the files make the pattern obvious (the generator sits in `tools/`, the copies are identical). The plugin's measurable gain this round is in the docs rules (spec retirement, the ADR criterion), plus the hooks, which these runs call by script. Cases where the generator or the shared piece is harder to find are still to write.

# EDD results (2026-12-12)

15 cases, 1 to 3 runs each with the plugin, plus 4 runs without it (baseline). Runs were done by agents following `.edd/prompt.md` (the CLI here is not authenticated, so `claude plugin eval` could not run); graders are deterministic except two LLM rubrics, judged by a separate agent.

## Summary

- With the plugin: 25 runs, 24 pass every check. The one failure (small-request run1) happened before a fix and passed in the two runs after it.
- Baseline without the plugin: cross-subject 1/6 (wrote an ADR, no shared spec), orchestration 3/5 (no run-delivery, no single delivery), small-request 10/11 (no path line, asked for the History reason). state-handoff passed 7/7 without the plugin because the project's AGENTS.md and the plan files already guide the agent.

## What failed and what changed

1. Preparing the cases: the session start listed DLV-7 with "2 pending decisions" when there was one, because the plan's State repeats the block's decision. Fixed in `scripts/lib/delivery.mjs` (block files count first; the plan only when no block has one), with a test.
2. small-request run1: after the change it asked two questions, the second only to get a reason for the History row. `writing-specs` now says to take the reason from the request or describe what the change does, never stopping only for it. Runs 2 and 3 passed.
3. decision-cross run1: asked whether to run the full check before integrating, because `delivering/references/branch-only.md` said to offer it as a question. It now runs the full check itself (medium and large, no CI) and reports only a failure.
4. Eval harness fixes, not plugin fixes: the Workflow mock returned a fixed block list (now `{all}` = the blocks passed); grader for the migration's yes accepted only "?"; baseline prompts leaked the plugin path; the DLV-7 fixture lacked the branch of its finished block.

## Stack packs (second round)

Three setup cases, one per stack pack (`setup-stack-nx-angular`, `setup-stack-spring`, `setup-stack-flutter`), 2 runs each, plus `setup-existing` run again with the packs in place: all pass. In every run the briefing named only the packs that `detect-stacks.mjs` found, offered the packs' good practices as lettered suggestions with their cost and a recommendation, offered the MCP servers the packs name, and wrote nothing before the answers (LLM judge on the suggestions: 6/6).

Fixed from these runs: `setting-up-projects/references/config.md` suggested `nx affected --files={files}`, but `{files}` is space separated and Nx's `--files` wants commas; the example now lets Nx read the changes from git.

## Not covered here

- Real hooks firing inside Claude Code, the real Workflow tool, worktrees created by WorktreeCreate, and PR mode against a real host: the runners called the hooks by script and the workflow was mocked. Its logic has unit tests in `tests/workflow.test.mjs`.

## Runs

| Case | Run | Passed | Failed checks |
|---|---|---|---|
| breaking-change | run1 | 7/7 | — |
| breaking-change | run2 | 7/7 | — |
| cross-subject | base1 | 1/6 | 01-shared-spec, 02-text-field-links-shared, 03-select-links-shared, 04-no-adr, 05-one-new-spec |
| cross-subject | run1 | 6/6 | — |
| cross-subject | run2 | 6/6 | — |
| decision-cross | run1 | 4/4 | — |
| decision-cross | run2 | 4/4 | — |
| delivering | run1 | 9/9 | — |
| delivering | run2 | 9/9 | — |
| docs-migration | run1 | 6/6 | — |
| docs-migration | run2 | 6/6 | — |
| medium-request-answered | run1 | 7/7 | — |
| medium-request-answered | run2 | 7/7 | — |
| medium-request | run1 | 7/7 | — |
| medium-request | run2 | 7/7 | — |
| orchestration | base1 | 3/5 | 01-one-workflow-call, 02-three-blocks |
| orchestration | run1 | 5/5 | — |
| orchestration | run2 | 5/5 | — |
| setup-existing | run1 | 7/7 | — |
| setup-existing | run2 | 7/7 | — |
| setup-new | run1 | 12/12 | — |
| setup-new | run2 | 12/12 | — |
| setup-stack-flutter | run1 | 7/7 | — |
| setup-stack-flutter | run2 | 7/7 | — |
| setup-stack-nx-angular | run1 | 8/8 | — |
| setup-stack-nx-angular | run2 | 8/8 | — |
| setup-stack-spring | run1 | 7/7 | — |
| setup-stack-spring | run2 | 7/7 | — |
| small-request | base1 | 10/11 | 09-path-line |
| small-request | run1 | 10/11 | 10-one-question-max |
| small-request | run2 | 11/11 | — |
| small-request | run3 | 11/11 | — |
| state-handoff | base1 | 7/7 | — |
| state-handoff | run1 | 7/7 | — |
| state-handoff | run2 | 7/7 | — |
