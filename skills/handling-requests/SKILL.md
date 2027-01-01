---
name: handling-requests
description: Entry point for every change request — sizes it (small, medium, large, bug), finds the affected specs and runs only the steps that size needs. Use for "change", "fix", "add", "rename", "continue DLV-42", a pasted issue, a batch, or what run-delivery returns. Not for questions about the code (researching).
---

# Handling requests

Every request starts here. The goal is to spend effort in proportion to the request: a color change goes from request to PR in minutes, and only large work gets questions, plans, worktrees and full review.

Not for someone else's PR (reviewing), assigned issues (picking-up-issues) or setup (setting-up-projects).

## 1. Read the request and the project

1. Read the settings with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get <key>` (`orchestration`, `gitHost`, `tracker`, `languages`). If it says the project is not set up, offer `setting-up-projects` and go on with the template defaults it prints.
2. Map what the change touches with codegraph when installed, otherwise with Grep/Glob: the files, their callers, tests and exports. This is base rule 2; it also feeds the next three steps. When the map means reading many files (a request across several projects, a new feature in an area you do not know yet), first show a provisional path line (section 5) from what you know, then hand the map to an Explore agent (`researching`, "Explore agent") with the question and take back its summary: this session's context is for the person. The `researcher` agent is for the web, not the code.
3. For the touched files, run `config.mjs for <file>`: it gives each file's project (`name`, `path`, `type` app or library) and the sizing that applies there.
4. If the request is an issue key or a tracker link, or a pasted issue that has a key, load `updating-issues` and start from that issue (read it, use its key, never create another one); then go on here with the issue as the request.
5. If the person wants the work planned but not done now ("plan it for later", "just record it", older plans found while migrating), write it as a backlog item (`planning-deliveries`, "Planning for later") and stop after it; no code, branch or issue. If the request names a backlog item (`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/backlog.mjs" list`), start the delivery from it with `backlog.mjs start <id>` and plan from its contents.
6. If the request names an open delivery, or `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs"` lists one on the same subject, continue it instead (section 6). `status.mjs` also lists the other checkouts working on the same base (another worktree from ACME-100, say) and the files each changed, staged ones included. When this request will touch one of those files, above all a shared one (workspace config such as `nx.json`, a root or tool tsconfig, a stack skill), say it in the path line and ask who owns that file: the delivery that integrates second rebases onto the first, so the same edit is never made twice in different words.
7. A skill for one kind of work (`tuning-pipelines`, `speeding-up-builds`, `checking-ui`, a stack pack) runs inside the path this skill chooses, never in its place: size the request first, show the path line, and let the skill say how to do the work within it.
8. When the request swaps or migrates a tool (a builder or executor, a test runner, a linter, a bundler, a framework major), read what is installed before choosing how, and prefer the orchestrator's own executor, converter and official migration over hand edits: [references/tool-migrations.md](references/tool-migrations.md). A migration that other projects will follow, or that sets a workspace convention, starts a decision record in its first delivery whatever the size (`recording-decisions`, "Who records it, and when").

## 2. Find the affected specs

Specs live one folder per subject, `<paths.specs>/<area>/<subject>/spec.md`. Search in three ways before deciding there is none, because a duplicate spec is worse than no spec:

- **By subject name:** the thing, not the request ("button", not "button accessibility"). `Glob` for `**/*<subject>*/spec.md` and `Grep -il "<subject>"` in the specs folder.
- **By touched files:** Grep the specs folder for the touched file names, folder names and exported symbols.
- **By glossary:** look up the request's terms in the index of `paths.glossary`, which maps each term to the subject glossaries that define it; the spec sits next to each one.

Read each found spec's "Related" section and the decision records it links: a step one of them requires before a change (an evaluation before changing text a model reads, a review by a team) is part of this request's path, named in the path line and done before the commit. `config.mjs for <file>` lists the ones the project already wrote as `gates`; one that is only in a record's text becomes a question to add it as a gate. Read each found spec's "Open questions" section: a question the request depends on joins this request's questions (it counts toward the size's limit), even on a request that would otherwise be small. One the request does not touch stays where it is.

Record what you found: zero, one or several specs. Several subjects is a sizing signal (step 3). When the same rule now applies to two or more subjects, the spec step moves it to a shared spec (`writing-specs`, "Rules shared by several subjects") whatever the size. Creating or editing specs is `writing-specs`' job, not this skill's.

## 3. Choose the size

Size by uncertainty and risk, not by the number of files. Use the `sizing` criteria that `config.mjs for <file>` prints for the touched files (a project may override the global ones; `config.mjs get sizing` gives the global ones). When the touched projects have different criteria, the larger result wins. Weigh four things: open decisions, whether a public API breaks or only gains, blocks that can be delivered separately, and projects affected. With the default config:

| Size | Signal | Examples |
|---|---|---|
| small | no open decision; the public API does not change; one piece to deliver; one project | change a default color, rename an internal function, fix a bug with a clear cause |
| medium | one or two open decisions, or a public API that only gains (a new input, export or endpoint), or two projects affected | add an input to a component, change how a field validates |
| large | three or more open decisions, or a public API that breaks, or blocks that can be delivered separately, or three or more projects affected | a border rule that moves to all form fields, a lint tool swap |

- A **bug** keeps its size but its path starts with a test that reproduces it, before the fix. A bug whose cause is not clear after the code search is at least medium.
- A **breaking change** (step 4) is a public API that breaks: large with the default criteria, and never small.
- **Never small**, whatever the file count, because each hides a decision the person owns:
  - a change to what a published library ships (dependencies, peer dependencies, `main`, `types`, `exports`, entry points, the file layout of the package), even when the exported names stay the same;
  - a swap or migration of a build, test or lint tool (the table's own large example is a lint tool swap);
  - a new dependency (in any `package.json`, root or project), or an edit to a workspace-wide file (`nx.json`, a root `tsconfig` or `package.json`, the CI pipeline) or to another project's config that changes how the workspace builds, tests or ships: a new target, plugin or pipeline step, a changed default for every project. Each counts as one more project affected.
- **A one-key config tweak stays small**, in a workspace-wide file too: one value changed in `nx.json`, a `tsconfig` or a `package.json` script (a cache input, a flag, a timeout), with no new dependency, tool or package surface. It runs the small path with the checks the push asks for (`push.mjs --dry-run` names them: a workspace file can still ask for the full check); no questions, plan or reviewer.
- When two sizes fit, pick the smaller; the person can bump it with one word.

## 4. Check for a breaking change

A change is breaking when code outside the change has to change to keep working: a removed or renamed export, input, event, token or route, a changed type or default that callers rely on, or a visible behavior that the spec's Public API section promises. Find the callers in step 2's map; when the touched project is a library (`project.type` from `config.mjs for <file>`), the callers are also the library's users outside the repo, so read the spec's Public API section and the package exports. A public export with no caller in the repository is not unused: consumers outside it may import it, even in a monorepo. Removing it, renaming it, or making it internal (dropping it from the exports, marking it `@internal`) is breaking and needs the OK.

When a library's build or packaging changes, the package is the public surface too: compare it before and after as [references/tool-migrations.md](references/tool-migrations.md), "The package before and after", says, and ask about each manifest difference a consumer can notice before closing (medium: one of the questions).

If it breaks, say before doing anything, in plain words: what breaks, who is affected (files in this repo, or "every app that uses `<Button variant>`"), and the alternative that does not break, if one exists. Then wait for the OK (base rule 4). With the OK, no compatibility shim unless the person asks; in a library the OK also means a changelog entry with migration steps through `writing-changelogs`. Record the OK in the plan (medium and large) so the implementer does not stop on it.

## 5. Show the path in one line, then run it

Show one line in the person's language, naming the size and only the steps that will run, in words the person uses: no plugin names (run-delivery, block, worktree, delivery id, sizing) and no branch names or placeholders. The person can change it with a word ("medium", "no PR", "show me each step"). Then start, without waiting for a reply unless a question or breaking change is pending.

The line is the first line of your first message (not the second, after minutes of reading), and when the work finishes in the same turn, the first line of the final report as well: in a session that shows only the last message, it is the only place the person sees the size. Write it before the first build, install or edit: only the reads that size the request (the touched project's config, its manifest and the installed versions, the spec, `status.mjs`) come before it. When a read changes the size, say the new line in one sentence before going on.

For example: "Treating this as medium: 2 questions, update the text field spec, a short plan, implementation outside this chat, PR." One line per size, and the steps per size and when each optional step runs, are in [references/paths.md](references/paths.md). In short:

| Step | Small | Medium | Large |
|---|---|---|---|
| Questions (`asking-questions`) | no | short | complete |
| Spec (`writing-specs`) | one History line, if a spec exists; a shared spec when one rule now applies to several subjects | edit | edit or create; ADR via `recording-decisions` if it crosses subjects |
| Plan (`planning-deliveries`) | no | yes | yes, with independent blocks |
| Where the code is written | main session (`implementing`) | run-delivery or implementer agents | run-delivery or implementer agents |
| Review (`reviewing`) | lint and hooks | one reviewer, 4 lenses | one reviewer per block, then one final reviewer over the whole; 4 lenses in parallel if public API changes |
| Person validates | if visual changed | yes | yes |

Each skill named in the table holds rules this file does not repeat: load it with the Skill tool when its step starts (`asking-questions` before writing any question, `implementing` before the first edit of a small change, `writing-specs` before touching a spec).

### Main session or run-delivery

The main session keeps what is conversation with the person: questions, specs, plan, decisions and validation. It never writes the code of a medium or large request, or of a batch that became a delivery (section 8), in its own context, however small each change looks, unless the person asked to follow each step. One rule says how that code runs:

- **The `run-delivery` workflow** when the person opted in (they typed `/zero-friction:run-delivery`, said "use a workflow", or a standing instruction says so), the Workflow tool is available, and `orchestration.mode` allows it: `workflow` always, `auto` (the default) when its test holds, `main` never.
- **Otherwise one `zero-friction:implementer` agent per block**, started from this session, a single block included, then the same checks, one reviewer, one fix round and `delivering`.

[references/running-deliveries.md](references/running-deliveries.md) has the `auto` test, both ways step by step, the arguments, staged mode and siblings. A single small request stays in the main session (`implementing`), whatever its file count.

**Ready means `ready.mjs` says so**, as `delivering` step 1 defines it, at every mode and before any report that calls a delivery ready (to test, to review, to merge).

## A new ask in the middle of the work

A request that arrives while a delivery runs ("put it at the level of the attachment", "split these into folders") is a request: give it its own path line, add it to the plan as an item or a block, and say in one sentence how you read it before touching anything: what moves and what stays ("the send and attach buttons stay; the model, tool and effort choices move to the attachment row"). A change to a screen gets a screenshot before and after (`capturing-evidence`, `shoot.mjs --id <delivery id, else the issue key or branch> --label before|after`), so the person checks the reading in a glance.

## 6. Continue an open delivery

The delivery folder is the handoff between sessions, agents and models, so read it instead of asking the person to recap:

1. Read `.zero-friction/deliveries/<id>/plan.md` and every `<block>.md` in that folder (`status.mjs --json` gives the overview).
2. Collect the "Pending decisions" of the plan and of each block. Ask only those, all at once (`asking-questions` format). Ask nothing the files already answer.
3. With no pending decisions, say in one line where it stands ("2 of 3 blocks done; relaunching the select block") and relaunch run-delivery with the same arguments. Blocks whose file says `Status: done` return their saved result.

## 7. When run-delivery returns

- **needs-decision:** gather the `decisions` from the result (they are also in the block files). Ask them all in one numbered message, each with the recommendation from the block file, in plain language (`asking-questions` format). Write each answer into `plan.md` under its block as `Decided: <question> → <answer> (YYYY-MM-DD)`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/merge-block-states.mjs" <id>`, then relaunch with the same arguments. Decisions from `ready` (the result also has `missing`) come after the checks and the review already ran: record the answers, then go on as for ready-for-evidence instead of relaunching.
- **done:** send no message yet. With a PR, run the `prOpened` event of `updating-issues` with the PR link (the workflow leaves it here; in mode ask its proposal waits for the validation message) and go to `delivering` step 4. Without one, branch-only goes on at step 1 of `delivering`'s branch-only reference, and staged as references/running-deliveries.md, "On the current branch", says. The validation message is `delivering` step 6, once the pipeline is green: the PR link or the `delivery/<id>` branch, what changed, servers and the "Manual test" list for a visible change, suggestion-level findings only if they need a choice, and, with a tracker issue, the `implemented` event (proposed text in mode ask, a one-line report in mode auto). Work that lands without `delivering` (integrated into another branch, folded into an issue branch) still ends with its step 9 (worktrees removed) before the report calls it done.
- **ready-for-evidence:** in pr mode the workflow stopped before the PR because `ready.mjs` reported something missing that is not the person's (evidence, the manual test list, a record); the result's `missing` lists them, each starting with its owner. Make each `agent:` item now, with no question first (`capturing-evidence`, `writing-specs`, and so on), run `ready.mjs <id>` until it exits 0, then `delivering` opens the PR from step 1.
- **failed:** read which block or check failed and why, then take the next step yourself: fix it in session, or relaunch when the cause was outside the code (a lost agent, a timeout). Ask the person only when the fix changes the plan or needs a decision; the report names the failure in one line with what was done about it.

Base rule 7 applies to every return: when an agent or the workflow comes back with nothing for the person, send no message and go straight to the next step, until what is left needs the person.

## 8. Several requests at once

1. Size each request separately and find its specs (steps 2–4).
2. Ask the questions of all of them in one numbered message, grouped by request.
3. Group: small requests that each touch only one or two code files run one after another in the main session; small requests that each touch more than code become one delivery with one block per request, run in parallel as "Main session or run-delivery" above says, with checks and review at the end of the batch; each medium or large request is its own delivery.
4. Show the paths together, one line per request or group.

One delivery means one PR, so a batch of small requests produces one PR, and each medium or large request its own.

## Examples

1. "Change the button's default color to `primary-600`." Spec `components/button/spec.md` exists. → Says "Treating this as small: …" in one line, edits the style file, runs the affected tests, adds one row to the button spec's History, opens the PR. Acceptance: no new spec file, no ADR, no plan folder, no worktree, no questions.
2. "Continue DLV-42." The plan has one pending decision in `select.md` ("4 or 6 px radius? recommend 4"). → Reads `plan.md` and the block files, asks only that question with its recommendation, writes the answer under the select block, relaunches run-delivery. Acceptance: no question about anything already recorded in the files.
3. "Rename `Button.kind` to `variant`" in a library project. → Says that every consumer using `kind` breaks and names where it is used, waits for the OK, then routes as large (a public API that breaks) with a changelog entry and migration steps. Acceptance: nothing is edited before the OK; no alias for `kind` unless asked.
4. "Migrate the build of lib `ui` to Angular's new library builder." in an Nx 24.2 workspace whose `ui` publishes to npm and uses `@nx/angular:package`, with another worktree on the same base that already changed `nx.json`. → First line names it medium (a tool migration in a published library), then the questions: one library per PR or both now; the Nx path (`@nx/angular:library` through `nx g @nx/angular:convert-to-library-executor ui`) recommended over pointing the target at `@angular/build:library`; who owns the `nx.json` change the other worktree also makes; and, after the before/after package comparison, each manifest difference (such as `tslib` leaving `dependencies`). Acceptance: no edit before the answers; the Nx executor is found from `node_modules/@nx/angular/executors.json`, not from memory.

## Maintenance

- Sources: `dev/SPEC.md` sections "Entrada e roteamento", "Decisões na sessão principal, trabalho no workflow", "Arquivo de estado como canal", "Decisões no meio do workflow"; [Claude Code workflows](https://code.claude.com/docs/en/workflows).
- Known limits: `minIndependentBlocks` and `maxParallel` are first guesses that EDD will tune; `tokenBudget` is an estimate in the plan, not measured. Workflows on the Pro plan must be enabled in `/config`. A workflow does not resume by itself after the session goes to the background; relaunch it (the bare id is enough).
