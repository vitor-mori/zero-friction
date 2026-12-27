# Evals (EDD)

Cases that prove the plugin's behavior, from a one-line color change to a batch handled by run-delivery.

- `fixtures/acme-ui/base`: an Angular-like component library (button, text field, select) with lint and tests that run on plain Node.
- `fixtures/acme-ui/legacy-docs`: OpenSpec plus mattpocock-style docs (`.scratch/`, `GLOSSARY.md`, `docs/adr/`), for setup and migration.
- `fixtures/acme-ui/zf-config` and `zf-docs`: the same project after setup, with living specs and History tables.
- `fixtures/new-project`: an almost empty app.
- `fixtures/nx-angular`, `spring-api`, `flutter-app`: one project per stack pack, for the setup detection cases (`setup-stack-*`). `setup-stack-spring-generate` runs setup past the briefing on `spring-api` and checks that every name in `stackSkills` has a `SKILL.md` written through `install-stack-skills.mjs`, with no placeholder or empty folder left.
- `cases/<case>/`: `prompt.md`, `graders/*.md`, `setup.json` (fixture layers and git steps), optional `files/` (open deliveries) and `mock.json` (what Workflow returns).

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
