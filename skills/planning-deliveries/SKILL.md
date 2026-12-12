---
name: planning-deliveries
description: Writes the temporary plan of a medium or large delivery, or of a batch of small requests, in .zero-friction/deliveries/<id>/ (plan.md plus one <block>.md per block), with blocks that declare their files, interfaces and dependencies so independent blocks can run in parallel in run-delivery. Also merges block states into the plan and, with the person's yes, mirrors the items in one tracker issue. Use after the specs are settled for a medium or large request, when a batch goes to run-delivery, or when the person asks for a plan, tasks or a breakdown. Not for a single small request (no plan), not for specs or decisions, and not for closing a delivery (use delivering).
---

# Planning deliveries

One plan per delivery, not one file per ticket. The plan lists what will be done and how each item is proven; the block files hold where each part stands. Both are the handoff to the workflow, to another session and to another model, and both are deleted when the delivery closes, so nothing in them has to stay true forever.

## 1. Pick the id and create the folder

The id is the tracker issue key when the work has one (`PRT-123`), otherwise a short kebab-case name of the change (`outline-border`). It names the folder and the branch `delivery/<id>`.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/init-delivery.mjs" <id> "<title>" --specs components/text-field,shared/form-field --blocks shared-border,select
```

The script creates `plan.md` and one `<block>.md` per block from the templates and prints the folder path. If the folder already exists, the delivery is open: read it and continue it (see `handling-requests`) instead of planning again.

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

## 3. Decide what runs in parallel

Two blocks run in parallel only when they share no file and no interface. If they cross, either set `Depends on` so they run in order, or merge them into one block. Parallel blocks that edit the same file produce merge conflicts that `assemble-delivery.mjs` stops on, and that costs more than running them in order.

Verify: for every pair of blocks with `Depends on: none` between them, their Files globs do not overlap and their Interfaces lists share no name.

For a batch of small requests, each request is one block, usually with `Depends on: none`.

## 4. Record what the person already decided

Write in the plan, under the block it concerns, every answer the person gave during questions and every breaking-change OK:

```markdown
Decided: border radius 4 px (2026-12-12)
Decided: breaking change approved: `border` input removed, no alias (2026-12-12)
```

The implementer stops on any breaking change the plan does not record as approved, so a missing line here costs a needless round trip.

## 5. Fill the State section

The plan's "State" section uses the handoff format (summary in 2–3 sentences, pending decisions, next step). Start it as "Summary: not started. Pending decisions: none. Next step: run-delivery." After each stop of the workflow, merge the block files into it:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/merge-block-states.mjs" <id>
```

Block files are written only by the agent that owns the block; the main session writes decisions into `plan.md`, never into a block file, so two writers never collide.

## 6. Tracker issue (optional)

With a tracker in the config (`tracker.kind` not `none`), offer to mirror the plan's items as one issue with a task list. Create or edit it only after the person says yes, because other people see it. The state still lives in the local files, which are faster and cheaper to read than the issue.

## 7. Git

If `deliveriesInGit` is true, commit the plan folder so the delivery can continue on another machine; `delivering` removes it before the PR and `close-plan.mjs --check` blocks the PR while it is still committed. If false, the folder stays ignored.

## Hand-off to run-delivery

The blocks and their dependencies become the workflow's `blocks` argument:

```json
[{"name": "shared-border", "dependsOn": []}, {"name": "select", "dependsOn": ["shared-border"]}]
```

## Examples

1. Medium: "add a `clearable` input to the select." → One block, Files limited to the select folder, Interfaces `SelectComponent.clearable`, two items each with a check. Acceptance: one plan folder, one block file, no tracker issue without a yes.
2. Large: outline border for text field and select. → Blocks `shared-border` and `select`, with `select` depending on `shared-border` because both touch the field styles. Acceptance: no two blocks with overlapping Files run in parallel.
3. Batch of three small requests that each edit code and a spec. → One delivery, three blocks with `Depends on: none` and disjoint Files. Acceptance: one plan, one PR at the end.

## Maintenance

- Sources: `docs/SPEC.md` sections "Plano e estado da entrega", "Arquivo de estado como canal"; `templates/plan.md`, `templates/block.md`; `scripts/README.md` (deliveries); [ai-memory](https://github.com/akitaonrails/ai-memory) handoff format.
- Date: 2026-12-12.
- Known limits: file overlap is checked by reading globs, not by the script; an indirect coupling (dependency injection, a shared template) can still conflict, and `assemble-delivery.mjs` reports it at merge time.
