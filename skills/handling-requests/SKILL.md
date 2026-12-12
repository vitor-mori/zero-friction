---
name: handling-requests
description: Entry point for every change request in a zero-friction project. Sizes the request (small, medium, large, or bug), finds the affected specs, spots breaking changes, shows the chosen path in one line, then runs only the steps that size needs, in the main session or through the run-delivery workflow. Also continues an open delivery, handles a batch of several requests, and acts on what run-delivery returns (needs-decision, done, failed). Use for "change", "fix", "add", "rename", "implement", "continue DLV-42", a pasted issue, or a list of requests. Not for answering a question about the code (use researching), reviewing someone else's PR (use reviewing), listing assigned issues (use picking-up-issues) or setting up the project (use setting-up-projects).
---

# Handling requests

Every request starts here. The goal is to spend effort in proportion to the request: a color change goes from request to PR in minutes, and only large work gets questions, plans, worktrees and full review.

## 1. Read the request and the project

1. Read `.zero-friction/config.json` (`sizing`, `orchestration`, `projectType`, `gitHost`, `tracker`, `languages`). If it is missing, say the project is not set up, offer `setting-up-projects`, and handle the request as if the defaults in the plugin's `templates/config.json` applied.
2. Map what the change touches with codegraph when installed, otherwise with Grep/Glob: the files, their callers, tests and exports. This is base rule 2; it also feeds the next three steps.
3. If the request names an open delivery, or `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs"` lists one on the same subject, continue it instead (section 6).

## 2. Find the affected specs

Specs live one per subject under `paths.specs`. Search in three ways before deciding there is none, because a duplicate spec is worse than no spec:

- **By subject name:** the thing, not the request ("button", not "button accessibility"). `Glob` for `**/<subject>*.md` and `Grep -il "<subject>"` in the specs folder.
- **By touched files:** Grep the specs folder for the touched file names, folder names and exported symbols.
- **By glossary:** look up the request's terms in the index of `paths.glossary`, which maps each term to the specs that use it.

Record what you found: zero, one or several specs. Several subjects is a sizing signal (step 3). Creating or editing specs is `writing-specs`' job, not this skill's.

## 3. Choose the size

Use the three criteria in `sizing` from the config; they may differ per project. With the default config:

| Size | Typical signal | Examples |
|---|---|---|
| small | a few files of one subject, no open design decision | change a default color, rename, fix a bug with a clear cause |
| medium | one subject with one or two decisions, or a public API change | add an input to a component, change how a field validates |
| large | several subjects, or work that splits into parallel blocks | a border rule that moves to all form fields, a lint tool swap |

- A **bug** keeps its size but its path starts with a test that reproduces it, before the fix. A bug whose cause is not clear after the code search is at least medium.
- A **breaking change** (step 4) makes the request at least medium.
- When two sizes fit, pick the smaller; the person can bump it with one word.

## 4. Check for a breaking change

A change is breaking when code outside the change has to change to keep working: a removed or renamed export, input, event, token or route, a changed type or default that callers rely on, or a visible behavior that the spec's Public API section promises. Find the callers in step 2's map; for a library (`projectType: "library"`), the callers are the library's users, so read the spec's Public API section and the package exports.

If it breaks, say before doing anything, in plain words: what breaks, who is affected (files in this repo, or "every app that uses `<Button variant>`"), and the alternative that does not break, if one exists. Then wait for the OK (base rule 4). With the OK, no compatibility shim unless the person asks; in a library the OK also means a changelog entry with migration steps through `writing-changelogs`. Record the OK in the plan (medium and large) so the implementer does not stop on it.

## 5. Show the path in one line, then run it

Show one line in the person's language, naming the size and only the steps that will run, in words the person uses: no plugin names (run-delivery, block, worktree, delivery id, sizing). The person can change it with a word ("medium", "no PR", "show me each step"). Then start, without waiting for a reply unless a question or breaking change is pending.

The line is the first line of your first message, and when the work finishes in the same turn, the first line of the final report as well: in a session that shows only the last message, it is the only place the person sees the size.

- Small: "Treating this as small: edit, lint, affected tests, one History line in the button spec, PR."
- Bug: "Treating this as a small bug: test that reproduces it, fix, affected tests, PR."
- Medium: "Treating this as medium: 2 questions, update the text field spec, a short plan, implementation outside this chat, PR."
- Large: "Treating this as large: research, questions, 3 specs and a decision record, a plan in 3 parts that run in parallel, PR."

The steps per size, and when each optional step runs, are in [references/paths.md](references/paths.md). In short:

| Step | Small | Medium | Large |
|---|---|---|---|
| Questions (`asking-questions`) | no | short | complete |
| Spec (`writing-specs`) | one History line, if a spec exists | edit | edit or create; ADR via `recording-decisions` if it crosses subjects |
| Plan (`planning-deliveries`) | no | yes | yes, with independent blocks |
| Where the code is written | main session (`implementing`) | run-delivery | run-delivery |
| Review (`reviewing`) | lint and hooks | one reviewer, 4 lenses | per block plus final; 4 lenses in parallel if public API changes |
| Person validates | if visual changed | yes | yes |

## Main session or run-delivery

The main session keeps what is conversation with the person: questions, specs, plan, decisions and validation. Implementation, checks, review and the PR run in the `run-delivery` workflow, because each agent's return goes into a script variable instead of the conversation, which keeps this session short and free of status chatter.

Start run-delivery when any of these holds:

- the plan has `orchestration.workflowMinBlocks` (default 2) or more blocks;
- `orchestration.workflowMinRequests` (default 2) or more small requests arrive together and each touches more than code (a spec, a skill, a changelog, a test);
- the request is medium or large, even with one block, unless the person wants to follow step by step.

Stay in the main session for a single small request that touches one or two files, a question about the code, or when the person asks to follow each step.

How to start it depends on the session, because Claude Code runs a workflow only when the person opted in to it, and some sessions have no Workflow tool at all (`claude -p`, for one):

- **The person opted in** (they typed `/zero-friction:run-delivery`, said "use a workflow" or "run run-delivery", or a standing instruction says so) and the Workflow tool is available: start it with the arguments below.
- **Otherwise:** write the plan first, then run the same steps with the Agent tool, as the workflow would: one `zero-friction:implementer` per block, all blocks of a wave in one message so they run in parallel (each gets its own worktree), then `merge-block-states.mjs`, the checks, one `zero-friction:reviewer`, one fix round and `delivering`. Say in the path line that the person can type `/zero-friction:run-delivery <id>` next time to keep this chat shorter.

Never implement a medium or large request, or a batch that became a delivery (step 8), directly in the main session, however small each change looks, unless the person asked to follow each step.

Arguments:

```json
{"pluginRoot": "${CLAUDE_PLUGIN_ROOT}", "delivery": "<id>", "blocks": [{"name": "<block>", "dependsOn": []}],
 "baseBranch": "<gitHost.baseBranch>", "mode": "<gitHost.mode>", "lenses": ["correctness","reuse","api-docs","project-rules"],
 "parallelReview": false}
```

`blocks` and `dependsOn` come from the plan's "Depends on" lines; `parallelReview` is true only for large deliveries that change a public API.

## 6. Continue an open delivery

The delivery folder is the handoff between sessions, agents and models, so read it instead of asking the person to recap:

1. Read `.zero-friction/deliveries/<id>/plan.md` and every `<block>.md` in that folder (`status.mjs --json` gives the overview).
2. Collect the "Pending decisions" of the plan and of each block. Ask only those, all at once (section 7). Ask nothing the files already answer.
3. With no pending decisions, say in one line where it stands ("2 of 3 blocks done; relaunching the select block") and relaunch run-delivery with the same arguments. Blocks whose file says `Status: done` return their saved result.

## 7. When run-delivery returns

- **needs-decision:** gather the `decisions` from the result (they are also in the block files). Ask them all in one numbered message, each with the recommendation from the block file, in plain language (`asking-questions` format). Write each answer into `plan.md` under its block as `Decided: <question> → <answer> (YYYY-MM-DD)`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/merge-block-states.mjs" <id>`, then relaunch with the same arguments.
- **done:** show what the person needs to validate and nothing else: the PR link (or the `delivery/<id>` branch in branch-only mode), what changed in two or three lines, the story or playground link or screenshot when something visual changed, and suggestion-level findings only if they need a choice. After the OK, hand off to `delivering` for merge and closing.
- **failed:** say in one line which block or check failed and why, and offer the next step (fix in session, relaunch, or change the plan).

Base rule 7 applies to every return: when an agent or the workflow comes back with nothing for the person, send no message. A line like "No questions" or "Nenhuma pergunta" is noise; go straight to the next step.

## 8. Several requests at once

1. Size each request separately and find its specs (steps 2–4).
2. Ask the questions of all of them in one numbered message, grouped by request.
3. Group: small requests that each touch only one or two code files run one after another in the main session; small requests that each touch more than code become one delivery with one block per request, run in parallel through run-delivery, or through implementer agents when the workflow cannot start (see "Main session or run-delivery" above), with checks and review at the end of the batch; each medium or large request is its own delivery.
4. Show the paths together, one line per request or group.

One delivery means one PR, so a batch of small requests produces one PR, and each medium or large request its own.

## Examples

1. "Change the button's default color to `primary-600`." Spec `components/button.md` exists. → Says "Treating this as small: …" in one line, edits the style file, runs the affected tests, adds one row to the button spec's History, opens the PR. Acceptance: no new spec file, no ADR, no plan folder, no worktree, no questions.
2. "Continue DLV-42." The plan has one pending decision in `select.md` ("4 or 6 px radius? recommend 4"). → Reads `plan.md` and the block files, asks only that question with its recommendation, writes the answer under the select block, relaunches run-delivery. Acceptance: no question about anything already recorded in the files.
3. "Rename `Button.kind` to `variant`" in a library. → Says that every consumer using `kind` breaks and names where it is used, waits for the OK, then routes as medium with a changelog entry and migration steps. Acceptance: nothing is edited before the OK; no alias for `kind` unless asked.

## Maintenance

- Sources: `docs/SPEC.md` sections "Entrada e roteamento", "Decisões na sessão principal, trabalho no workflow", "Arquivo de estado como canal", "Decisões no meio do workflow"; [Claude Code workflows](https://code.claude.com/docs/en/workflows).
- Date: 2026-12-12.
- Known limits: the thresholds in `orchestration` are first guesses that EDD will tune. Workflows on the Pro plan must be enabled in `/config`; if the Workflow tool is unavailable, run the blocks with the `implementer` agent one by one and say so in one line. A workflow does not resume by itself after the session goes to the background; relaunch it.
