---
name: planning-deliveries
description: Writes the temporary plan of a medium or large delivery, or of a batch of small requests, in .zero-friction/deliveries/[id]/ (plan.md plus one file per block), with blocks that declare their files, interfaces and dependencies so independent blocks can run in parallel in run-delivery. Also merges block states into the plan and, with the person's yes, mirrors the items in one tracker issue. Use after the specs are settled for a medium or large request, when a batch goes to run-delivery, or when the person asks for a plan, tasks or a breakdown. Not for a single small request (no plan), not for specs or decisions, and not for closing a delivery (use delivering).
---

# Planning deliveries

One plan per delivery, not one file per ticket. The plan lists what will be done and how each item is proven; the block files hold where each part stands. Both are the handoff to the workflow, to another session and to another model, and both are deleted when the delivery closes, so nothing in them has to stay true forever.

## 1. Pick the id and create the folder

The id is the tracker issue key when the work has one (`PRT-123`), otherwise a short kebab-case name of the change (`outline-border`). It names the folder and the delivery branch: `delivery/<id>`, always so when the `run-delivery` workflow runs it. Only a delivery run in the main session, with no workflow, may use the issue branch itself (`DEV-1006`, with `worktree.branchPrefix` when the config sets one) when the session already works in that issue's worktree, which `push.mjs` treats as the same delivery.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/init-delivery.mjs" <id> "<title>" --specs components/text-field,shared/form-field --decisions 0012-shared-border.md --blocks shared-border,select --reason "<why, in one line>"
```

The script creates `plan.md` and one `<block>.md` per block from the templates, in the checkout the session works in (a linked worktree, such as the issue's own, keeps its own plans; the main checkout keeps those made there), and prints the folder path relative to that checkout. Read and edit the plan there. `--reason` fills the plan's `Reason:` line: why the change is made, in the person's words and in `languages.specs`, with no plugin words (block, delivery, State). When the delivery closes it becomes the Reason column of the specs' History, so fill it before the plan is shown; edit the line later if the reason changes. If the folder already exists, the delivery is open: read it and continue it (see `handling-requests`) instead of planning again. If it exists in another checkout, the script names that folder: continue the work there, or, when this checkout is where the work goes on, ask the person before moving the folder here.

`--specs` and `--decisions` list every spec subject and decision record the work will change, not only the one the request names: search `paths.specs` and `paths.decisions` for the projects, components, files and tools the blocks touch (`grep -rl <name> <folder>`), and add each one whose text the change makes untrue. `ready.mjs` refuses a delivery whose change edits a spec or a decision record the plan does not list.

## 2. Cut the work into blocks

A block is a piece that one `implementer` can finish and check on its own, in its own worktree. Prefer vertical slices (one behavior working end to end) over layers (all the types, then all the templates), because a slice can be checked alone.

For each block, fill in `plan.md`:

```markdown
### select
Files: libs/ui/select/**
Interfaces: SelectComponent.border (input removed)
Depends on: shared-border

- [ ] Select uses the shared border (check: select story play test)
- [ ] Old border input removed, consumers updated (check: affected tests)
```

- **Files:** the paths or globs the block will change. The implementer stays inside them.
- **Interfaces:** public names the block changes (exports, inputs, events, tokens, routes), or `none`.
- **Depends on:** the block that must finish first, or `none`.
- **Items:** a checkbox list; each item names the check that proves it (a test, a story, a command, a screenshot). An item without a check cannot be closed honestly.
- **Reuse and generation:** three lines every block answers before it is implemented, because models rarely pick a refactor on their own but do when asked a direct question:
  - *Similar code found:* search for code of the same shape the block will add (`Grep` for the class or function skeleton, `Glob` for the folder pattern) and list the paths, or write "none" after searching.
  - *Generator:* run `node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs"` and name the one the block uses for new files, or "none exists".
  - *Shared piece:* the existing piece the block reuses; or the abstraction it proposes when this is the third copy of code that changes for the same reason (`extracting-generators` decides between a generator and a shared base); or one line on why the copies stay apart. A shared piece the person has not approved is a pending decision, not an item.

## 3. Decide what runs in parallel, and where

Two blocks run in parallel only when they share no file and no interface. If they cross, either set `Depends on` so they run in order, or merge them into one block. Parallel blocks that edit the same file produce merge conflicts that `assemble-delivery.mjs` stops on, and that costs more than running them in order.

Verify: for every pair of blocks with `Depends on: none` between them, their Files globs do not overlap and their Interfaces lists share no name.

For a batch of small requests, each request is one block, usually with `Depends on: none`.

Then decide where the blocks run, from `orchestration` (`config.mjs get orchestration`):

- Run-delivery or the main session: the rules (`orchestration.mode` and the `auto` conditions) are in one place, [handling-requests, "Main session or run-delivery"](../handling-requests/SKILL.md#main-session-or-run-delivery). Apply them to the blocks you just drew.
- Pass `maxParallel` to run-delivery; a wave wider than it runs in slices. Write the expected size in the State section's Summary ("3 blocks, about N agent runs"), and if the work grows past `orchestration.tokenBudget`, stop and ask whether to cut scope instead of growing the delivery.
- Every decision the person has to make is asked and recorded (step 4) before run-delivery starts: a workflow cannot ask in the middle.

## 4. Record what the person already decided

Write in the plan, under the block it concerns, every answer the person gave during questions and every breaking-change OK, and keep doing it while the work runs: a choice they make later in the conversation ("keep the old input", "OK to break it") gets its line in the same turn, and the pending line it answers is cleared. `ready.mjs` refuses a delivery whose block changed the public API with no `Decided:` line for the break, or with pending decisions still listed:

```markdown
Decided: border radius 4 px (2026-12-12)
Decided: breaking change approved: `border` input removed, no alias (2026-12-12)
```

The implementer stops on any breaking change the plan does not record as approved, so a missing line here costs a needless round trip.

When the plan lists several specs, give each its own History text, so the rows say what changed in that subject and not the same sentence everywhere: `Change (components/select): placement input` and `Reason (components/select): ...` lines below `Reason:`. An `Issue: DEV-1006` line names the issue when the delivery id is not its key (a worktree made from an issue branch); without it, `close-plan.mjs` takes the key from the branch or the branch it started from.

## 5. Fill the State section

The plan's "State" section uses the handoff format (summary in 2–3 sentences, pending decisions, next step). `init-delivery.mjs` already writes the starting State. After each stop of the workflow, merge the block files into it:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/merge-block-states.mjs" <id>
```

Block files are written only by the agent that owns the block; the main session writes decisions into `plan.md`, never into a block file, so two writers never collide.

## 6. Tracker issue (optional)

With a tracker in the config (`tracker.kind` not `none`):

- **The delivery already has an issue** (the id is its key): never create another. The `planned` event of `updating-issues` says whether the plan's items go to that issue (`checklist`) and whether to ask first.
- **No issue yet:** offer to create one with the plan's items as a task list, and create it only after the person says yes, because other people see it. Write its key after the id in the plan's title line, so `delivering` and `updating-issues` find it.

The state still lives in the local files, which are faster and cheaper to read than the issue.

## Planning for later

When the person wants the work planned and not done now, or older plans turn up while migrating a project, write a backlog item instead of a delivery: no delivery folder, no branch, no issue unless they ask for one.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/backlog.mjs" add <id> "<title>" --specs area/subject --reason "<why>" [--issue DEV-1339] [--origin "migration of plans/x.md"] [--from <older plan file or open delivery id> [--park]]
```

- The item is one file in `paths.backlog` (default `docs/backlog/<id>.md`): title, issue key or `-`, specs, reason, origin, what to do (items with their checks), decisions already made and open questions. It is committed with the docs, so it survives machines and sessions; it is not an open delivery and the session start never calls it stale.
- `--from` copies an older plan as written and leaves the original where it is: removing it is the person's call (in a docs migration, the migration's own yes covers it). `--park` also removes an open delivery folder the person chose to put off.
- When the issue key in the request does not match `tracker.issuePattern`, record it in the item anyway and say in one line that the pattern does not cover it; changing the config is a question for the person, not part of recording the plan.
- Specs keep describing what exists. A planned change to a subject waits in the item; the spec's "Open questions" can point to it when a question is part of it.
- An issue created later is linked with `backlog.mjs link <id> <KEY>` (creating one is visible to others, so only after a yes, through `updating-issues`).
- To do the work: `backlog.mjs start <id> --blocks a,b` opens the delivery (named by the issue key when there is one) with a `Backlog:` line pointing to the item; plan the blocks from the item, and `close-plan.mjs` deletes the item in the same PR. `backlog.mjs drop <id>` removes an item the person no longer wants.

## 7. Git

If `deliveriesInGit` is true, commit the plan folder so the delivery can continue on another machine; `push.mjs` pushes it with the branch, `delivering` removes it before the PR and `close-plan.mjs --check` blocks the PR while it is still committed. If false, the folder stays ignored.

## Hand-off to run-delivery

The blocks and their dependencies become the workflow's `blocks` argument:

```json
[{"name": "shared-border", "dependsOn": []}, {"name": "select", "dependsOn": ["shared-border"]}]
```

## Examples

1. Medium: "add a `clearable` input to the select." → One block, Files limited to the select folder, Interfaces `SelectComponent.clearable`, two items each with a check, the reuse item filled (the text field's clear button found and reused). Acceptance: one plan folder, one block file, no tracker issue without a yes, no empty reuse line.
2. Large: outline border for text field and select. → Blocks `shared-border` and `select`, with `select` depending on `shared-border` because both touch the field styles. Acceptance: no two blocks with overlapping Files run in parallel.
3. Batch of three small requests that each edit code and a spec. → One delivery, three blocks with `Depends on: none` and disjoint Files. Acceptance: one plan, one PR at the end.
4. Request "do PRT-130", an existing Jira issue. → Id `PRT-130`, no new issue; the plan's items go to PRT-130 only if `issueUpdates.on.planned` lists `checklist`. Acceptance: no create call to the tracker.
5. Session in the worktree of issue DEV-1006 (`worktree.dir` outside the repository), main checkout on `master`, request "plan ai-providers". → `init-delivery.mjs ai-providers ...` prints `.zero-friction/deliveries/ai-providers`, inside the DEV-1006 worktree. Acceptance: `plan.md` reads from the worktree, nothing new in the main checkout, and with `deliveriesInGit: true` the plan is committed on the DEV-1006 branch.
6. "Record the date picker plan, we do it next quarter" during a migration. → `backlog.mjs add date-picker` with the specs, the reason and the old plan's items; no delivery folder, no branch, no issue. Acceptance: one file in the backlog folder, `status.mjs` lists no open delivery.

## Maintenance

- Sources: `dev/SPEC.md` sections "Plano e estado da entrega", "Arquivo de estado como canal"; `scripts/delivery/templates/plan.md`, `scripts/delivery/templates/block.md`; `scripts/README.md` (deliveries); [ai-memory](https://github.com/akitaonrails/ai-memory) handoff format.
- Date: 2026-12-13; plans in the checkout the session works in added 2026-12-24, after a plan made from an issue's worktree landed in the main checkout and could not be read from the worktree.
- Known limits: file overlap is checked by reading globs, not by the script; an indirect coupling (dependency injection, a shared template) can still conflict, and `assemble-delivery.mjs` reports it at merge time.
