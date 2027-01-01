# Running a delivery

How the code of a medium or large request, or of a batch that became a delivery, runs once its plan is written. The rule itself is in SKILL.md, "Main session or run-delivery"; this file is the detail.

## Which way

Claude Code runs a workflow only when the person opted in to it, and some sessions have no Workflow tool at all (`claude -p`, for one). So the workflow runs when three things hold: the person opted in (they typed `/zero-friction:run-delivery`, said "use a workflow" or "run run-delivery", or a standing instruction says so), the Workflow tool is available, and `orchestration.mode` (`config.mjs get orchestration`) allows it:

- `workflow`: always, for planned work.
- `main`: never.
- `auto` (the default), when any of these holds:
  - the plan has `orchestration.minIndependentBlocks` (default 2) or more blocks with no file in common, each with its own check;
  - two or more small requests arrive together and each touches more than code (a spec, a skill, a changelog, a test), so each becomes an independent block;
  - the work would fill this session's context (many files to read, a long fix loop), even with one block, unless the person wants to follow step by step.

Older configs with `workflowMinBlocks`/`workflowMinRequests` read as `auto` with that block count.

In every other case the blocks run as `zero-friction:implementer` agents started from the main session, a single block included: parallel agents in a workflow cost several times the tokens of one session, and one block, or blocks that must run one after another, gain nothing from it. Say in the final report, once, that the person can type `/zero-friction:run-delivery <id>` next time to run it as a workflow and keep this chat shorter.

## With the workflow

Start it with the Workflow tool and the arguments below, or with the bare delivery id (`/zero-friction:run-delivery <id>`): the workflow then reads the rest from the plan and the config itself. Each agent's return goes into a script variable instead of the conversation, which keeps this session short and free of status chatter.

```json
{"pluginRoot": "${CLAUDE_PLUGIN_ROOT}", "delivery": "<id>", "deliveryDir": "<absolute delivery folder>", "blocks": [{"name": "<block>", "dependsOn": []}],
 "baseBranch": "<worktree-base.mjs of delivery/<id>>", "mode": "<gitHost.mode>", "lenses": ["correctness","reuse","api-docs","project-rules"],
 "parallelReview": false, "maxParallel": <orchestration.maxParallel>, "size": "<medium|large>"}
```

- `deliveryDir` is the `dir` field of the delivery in `status.mjs --json`: the folder in the checkout this session works in, so the implementers in their own worktrees read the right plan.
- `baseBranch` is what `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/worktree-base.mjs" of delivery/<id>` prints: `gitHost.baseBranch` unless a base is set (`worktree-base.mjs set ACME-100`) or the session sits on another branch, so a delivery built on an issue branch starts from it and goes back into it.
- Add `"branchPrefix"` with `worktree.branchPrefix` only when the config sets one.
- `mode` is `staged` when the person asked for the work on the current branch with no commit or PR (below).
- `blocks` and `dependsOn` come from the plan's "Depends on" lines; `parallelReview` is true only for large deliveries that change a public API; `maxParallel` caps how many implementers run at once.
- `size` is the size from SKILL.md section 3; `large` adds one review per block before the final one.

The workflow refuses ids, block names, branches and folders that are not safe in a command; an id is letters, digits, `.`, `_` and `-`.

## With implementer agents

Write the plan first, then run the steps the workflow would, with the Agent tool: `assemble-delivery.mjs <id> --prepare --base <base>`; one `zero-friction:implementer` per block, all blocks of a wave in one message so they run in parallel (each gets its own worktree); `merge-block-states.mjs <id>`; `assemble-delivery.mjs <id> --branches ...`; the checks (`checks/affected.mjs`); one `zero-friction:reviewer`; one fix round, reviewed again unless `checks/fix-size.mjs` exits 0 (`reviewing`, "After the fixes"); `ready.mjs reviewed <id> --findings <n>` once the blockers are fixed; then `delivering`. Never replace the implementers with general-purpose agents and prompts written by hand in the same checkout: they skip the block rules, the checks and the review.

## On the current branch, staged, no commit or PR

When the person wants the result as staged changes on the branch they are on (to test it before deciding), the delivery still runs as above, with `"mode": "staged"`: the implementers work isolated in their own worktrees, the checks and the final review run, and the result is staged in this checkout with no commit and no PR. Before saying the work is ready to test, `records.mjs` and the final review must have run; say what each found. Before asking whether to commit, start the servers a visible change needs and give the manual test list, as `delivering` step 6 and its serving-for-review reference say.

## Siblings, again

Run `status.mjs --siblings --json` again before starting the blocks and before the final report: another checkout on the same base may have staged or committed a file this delivery also changes since the start. A file both changed is named in the report with who integrates second; `integrate.mjs` carries only commits, so another checkout's staged work comes over with `git diff --cached` there and `git apply --3way` here, after the person's yes.
