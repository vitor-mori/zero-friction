---
name: reviewing
description: Runs the read-only reviewer agent over a diff, a delivery or a pull request (correctness, reuse, public API and docs, project rules) and turns findings into fixes or draft comments. Use when asked to review the current changes, a branch or someone else's PR, or a medium or large change is reviewed outside run-delivery. Not for small changes (lint and hooks), writing code, or answering comments on the person's own PR (delivering).
---

# Reviewing

Review costs tokens and attention, so it scales with the change. The `reviewer` agent works with clean context and cannot write anything (the write-guard hook denies it), which is why its findings are trustworthy as an outside look.

## How much review

| Change | Review |
|---|---|
| Small | None beyond lint and the hooks |
| Medium | One `reviewer` with all four lenses |
| Large | One `reviewer` per block branch (correctness and project rules), then one final `reviewer` with all four lenses over the whole delivery (run-delivery does both when it gets `size: "large"`) |
| Large with a public API change | The final review runs as four reviewers in parallel, one lens each |

Inside run-delivery the workflow does this itself: pass `lenses` and set `parallelReview: true` only for the last row. This skill covers reviews started from the main session.

## The four lenses

Named in the agent file; pass them by these names:

1. `correctness`: does what the plan and spec say; edge cases, errors, tests that prove it.
2. `reuse`: duplicates something the project, platform or a dependency already does; can be shorter without losing validation, security or accessibility.
3. `api-docs`: breaking changes without an OK (including a public export of a published library removed, renamed or marked internal because the repository does not use it), missing changelog entry, specs not updated, terms that differ from the subject's `glossary.md` or the project glossary. The reviewer runs `records.mjs` (what it lists: `delivering` step 1) and checks the diff has each record it owes.
4. `project-rules`: the project's skills that `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` lists for each touched file (`skillFiles` gives each `SKILL.md`: stack skills, the plugin's packs installed in the project, a library's usage skills), and design system divergences recorded in the specs. The reviewer reads those files itself and names them in its "Rules applied" section.

## Running it

Start the `reviewer` agent (Agent tool) with: what to review (a branch and base, a diff range, `.zero-friction/deliveries/<id>/`, or a PR number), the specs that apply, and the lenses. For four parallel lenses, start four reviewers in one message, one lens each.

The agent returns findings as `[blocker|suggestion] path:line — problem — fix`, and pending decisions.

## Using the findings

- **Blockers** on the person's own change: fix them (in session for small, or one fix round in the workflow), then run the affected tests again.
- **Suggestions:** apply the ones that are clearly right and cheap; mention the rest in one line only if they need the person's choice.
- **Pending decisions:** ask with `asking-questions`, all at once.
- **Findings "none":** say nothing about the review and move to the next step (base rule 7).
- **Rules applied** names no skill while the change touches code, or lists skills as missing: the project's rules were not part of the review. Say so in one line, with the fix: map the skills in `stackSkills` (`setting-up-projects`, "Project rules in review").

Verify each blocker before acting on it: open the file at the line and confirm the problem exists. A reviewer with clean context can misread intent the spec explains.

## After the fixes

A request to review and fix ("faça a revisão … e corrija o que encontrar") asks for the change to reach ready, not for a list of what is left. When the review led to fixes, in the same turn:

1. When the fixes changed code, run the `reviewer` again on what they changed, with the same lenses, and fix its blockers. Skip it when the fixes are small and touch only what the findings named: `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/fix-size.mjs" --findings "<path:line>,<path:line>"` (the findings' lines; `--from <commit>` when the fixes are committed) exits 0 for under 20 changed lines, each within 5 lines of a named line, with no new or deleted file. Say in the report that the second review was skipped and why (`fix-size.mjs`: N lines next to the findings). After a skipped review, `ready.mjs reviewed <id>` records the first one, since nothing beyond its findings changed.
2. Carry the change to ready as `delivering` step 1 says: the affected tests, the checks the push asks for (`push.mjs --dry-run`), the records, and for a delivery `ready.mjs <id>` until it exits 0; for a visible change, the evidence (`capturing-evidence`) and the plan's manual test list, with the servers running (`delivering` step 6).
3. Only then report: what the review found, what changed, what each check gave, and last what needs the person (a pending decision, a check only they can do). None of the steps above is a next step to list or to ask leave for (base rule 7).

A review of someone else's PR, or one the person asked for without fixes, stops at the findings.

## Someone else's PR

When the PR is not the person's:

1. Get the diff through the configured `gitHost.connection` (for example `gh pr diff <n>`), or the branch.
2. Run the reviewer with the lenses that fit (all four by default).
3. Return the findings as draft comments, each with file, line and the comment text, written politely in the language the person writes in, as if they wrote it.
4. Do not post them. The person reads, edits and posts, because comments go out in their name. Post only if they then ask, and only the comments they approved.

## Examples

1. "Review my changes" on a medium branch. → One reviewer, four lenses; blockers checked and fixed; no message about the review if nothing was found. Acceptance: one agent call, no "no findings" message.
2. Large delivery that renames a public input. → Per-block reviews plus a final with four parallel reviewers. Acceptance: four reviewer calls for the final, each with one lens.
3. "Review PR 431 from Ana." → Draft comments listed for the person, none posted. Acceptance: no write call to the git host.
4. "Review DEV-1006 and fix what you find." → Findings fixed, a second review of the fixes (none when `fix-size.mjs` exits 0, said in the report), the full check, records, evidence and manual test list with servers running, then one report. Acceptance: no "still missing before the PR" list of steps the session could run, and no question asking leave to run them.

## Maintenance

- Sources: `dev/SPEC.md` sections "Entrada e roteamento" (Revisão row), "PR por entrega", "Referência: migração do particles" (4 fixed reviewers → one reviewer with 4 lenses); `agents/reviewer.md`.
- Date: 2026-12-28 ("After the fixes": a review asked as "review and fix" stopped with the second review, evidence, manual test and full check listed as missing, then asked leave to do them); 2026-12-30, the second review skipped for a small fix confined to the findings (`fix-size.mjs`; dev/PRINCIPLES.md, parsimony and speed). Inside run-delivery the second look still runs after a fix round: the workflow has no step that measures the fix yet.
- Known limits: the reviewer reads only what it is pointed to; a missing spec in the prompt weakens the correctness and api-docs lenses.
