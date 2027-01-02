# Evals (EDD)

Cases that prove the plugin's behavior, from a one-line color change to a batch handled by run-delivery.

- `fixtures/acme-ui/base`: an Angular-like component library (button, text field, select) with lint and tests that run on plain Node.
- `fixtures/acme-ui/legacy-docs`: OpenSpec plus mattpocock-style docs (`.scratch/`, `GLOSSARY.md`, `docs/adr/`), for setup and migration; `legacy-docs-questions` adds the open questions for `docs-migration-questions`.
- `fixtures/acme-ui/zf-config` and `zf-docs`: the same project after setup, with living specs and History tables.
- `fixtures/new-project`: an almost empty app.
- `fixtures/nx-angular`, `spring-api`, `flutter-app`: one project per stack pack, for the setup detection cases (`setup-stack-*`). `setup-stack-spring-generate` runs setup past the briefing on `spring-api` and checks that every name in `stackSkills` has a `SKILL.md` written through `install-stack-skills.mjs`, with no placeholder or empty folder left.
- `fixtures/lit-feed`, `go-orders`, `helpdesk-ai`, `empty-folder`: stacks no pack covers (Lit with a WebSocket feed and a Figma link; Go with gRPC and PostgreSQL; FastAPI calling Claude over pgvector) and an empty folder, each with caveats already in the code. `setup-unlisted-*` run setup past the briefing and check the researched skill (`$EDD_SKILL`), the domain packs and whether the caveats in the code were caught; `setup-empty-goal` checks a researched briefing with options and nothing written; `caveat-during-work` (on `lit-feed` plus `lit-feed-zf`) checks that a caveat in the project's skill is caught while a change is planned.
- `fixtures/cov-*`: small layers for the coverage cases (`cov-*`): CI run exports, slow tests, UI capture, design-system sources, the UI hooks.
- `cases/<case>/` (68 cases): `case.yaml` (the official format: name and `scaffold_script`), `scaffold.sh` (lays the fixture into the run's folder through `run-local.mjs scaffold`, for `claude plugin eval`), `prompt.md`, `graders/*.md`, `graders-local/*.md` (graders only `run-local.mjs` runs), `setup.json` (fixture layers and git steps), optional `files/` (open deliveries) and `mock.json` (what Workflow returns).

## Running

With an authenticated CLI: `claude plugin eval . --eval-dir dev/evals/cases --max-cost-usd 5` (the `regex`, `file_exists` and `llm` graders use the official format).

Without one, `run-local.mjs` prepares each case as a git repo and builds the prompt a runner agent receives, then grades the result:

```bash
node dev/evals/run-local.mjs prepare all --runs 2          # new round: <work>/runs/<date-time>/<case>/<run>/.edd/prompt.md
node dev/evals/run-local.mjs prepare small-request --runs 1 --baseline --round latest   # same round, without the plugin
# run an agent per prompt file; it writes .edd/final.md and .edd/calls.jsonl
node dev/evals/run-local.mjs grade all     # the newest round
node dev/evals/run-local.mjs report        # paste the table into dev/evals/RESULTS.md
```

Local-only grader types: `unchanged` (globs that must not change since the start) and `shell` (a command that must exit 0). Shell graders get `$EDD_RAN <regex> [--tool Skill] [--not] [--before <regex>]` to check which tools and skills a run called and in what order; it reads `.edd/trace.jsonl`, so in local subagent runs (no trace) it exits 77 and the grader shows as "needs a trace" instead of failing. Skill-trigger cases (a skill that must or must not load) are measured only with `claude plugin eval`. With an authenticated CLI, `run-local.mjs cli <cases>` runs `claude -p` per case and keeps its trace, so trace-only checks and `graders-local/` both run; `grade` then reads that round, and `run-local.mjs judge <cases>` grades the `llm` graders of a round again (three votes each, `--judge-model`, default `sonnet`). The runner calls the plugin's real hooks through `.edd/hook.sh`; Workflow and Agent calls are recorded in `.edd/calls.jsonl` and answered from `mock.json`.

## Routing

Claude Code picks the skill to load from a listing of each skill's name and description, so a shorter or reworded description can change which skill fires. Trigger cases are measured with `claude plugin eval`; where no signed-in Claude Code can run it, `routing/` is the proxy: a model gets the listing and a batch of user messages and names, for each, the one skill it would load first, or `none`. The same cases run against the listing before and after a change.

- `routing/cases.json`: 188 cases. Each of the 46 skills and stack packs (30 skills, 16 packs; a pack loads once a project installs it, so it counts as listed) has three that should load it: one direct, one in everyday words, one in casual Portuguese. Thirty-five near misses expect the neighbouring skill, chosen by the rule the skills' own bodies give on who owns what (for example a new change request goes to `handling-requests` before `implementing`), and fifteen expect `none`. The cases were written from the skill bodies, never from their descriptions; ids are opaque so they hint at nothing, and about a fifth are marked `heldOut` for reporting.
- `routing/route.mjs`: builds the listing at a git ref or the working tree, writes the judge prompts, grades the answers and compares two gradings. Its files go under `<work>/routing/<date-time>/` (the work folder above), never into the repo.

A round:

```bash
node dev/evals/routing/route.mjs listing --ref 0af0f61                      # the listing and its size (36003 characters at 0af0f61)
node dev/evals/routing/route.mjs prompt --ref 0af0f61 --batch all/4         # new round: four prompt files
node dev/evals/routing/route.mjs prompt --ref WORKTREE --batch all/4 --round latest   # the new descriptions, same batches
# give each prompt file to an agent with no other context; save its JSON reply as the answers file the command named
node dev/evals/routing/route.mjs grade --answers <round>/answers-0af0f61-*.json
node dev/evals/routing/route.mjs compare --before <round>/answers-0af0f61-*.json --after <round>/answers-WORKTREE-*.json
```

`grade` prints overall accuracy, should-trigger (direct and indirect), near-miss and none accuracy (with how many `none` cases triggered a skill), accuracy per language and for held-out cases, each skill's hits out of 3 with what it got instead, and which skills were chosen wrongly. `compare` puts two gradings side by side and lists the skills whose hits dropped and the cases that turned wrong or right. Answers from several files with the same ids (another `--seed`, a second run) count as more trials, so hits can be fractional. `--seed` changes the listing order and the batches; use the same seed for before and after, and more than one seed to see how much order matters.

Limits: it is one model choosing from a listing, not the Claude Code harness, so it says nothing about when a skill is offered, the agent's own context or what happens after the skill loads. The listing is complete unless `--budget <chars>` is given: then descriptions are dropped from the end of the listing, names kept, until it fits, as Claude Code does when the listing overflows its share of the context (about 1% of the window). A listing with names only (as Codex now shows) is close to `--budget 1`. Expected answers follow the skills' text at the time the cases were written; when a skill's ownership rules change, update the cases with it.
