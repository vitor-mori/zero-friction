---
name: running-evals
description: Runs eval-driven development (EDD, test-driven development for AI behavior) for skills, agents, MCP servers, prompts and the whole plugin. Lists real failures first, writes cases with checks, runs a baseline, then changes one thing per round within a budget set up front, against a "not worse" bar defined before running. Uses `claude plugin eval` (with and without the plugin, free and model-graded checks, --max-cost-usd) and direct API scripts for batch generation. Use when the person asks to "measure", "eval", "benchmark", "compare versions", "check if the skill triggers", or to prove that a change to a skill, agent, MCP server or prompt helps, and as the measuring step that authoring-skills and building-mcp-servers call after they write one. Not for unit or e2e tests of ordinary code, reviewing a diff (reviewing), writing or editing the skill or agent itself (authoring-skills), building the MCP server (building-mcp-servers), or the mechanical skill lint (authoring-skills).
---

# Running evals

EDD treats AI behavior the way TDD treats code: write down what "right" looks like, measure the current version, change, measure again. It is the default way to create or change any AI piece in this plugin, because text a model reads behaves differently from how it reads to us.

## 1. Read before writing cases

Start from real runs: session transcripts, review comments, failed deliveries, the person's complaints. List the failures you actually see, grouped by cause. Cases written before reading runs test imagined problems. `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/find-repeated-work.mjs"` surfaces repeated commands and questions from session logs, with the person's permission to read them.

## 2. Set the budget and the bar

Before any run, agree with the person (one numbered question, with your recommendation) on:

- **Budget:** maximum rounds and maximum cost in USD (for example 3 rounds, `--max-cost-usd 5`).
- **The bar:** what counts as success and what counts as "not worse", per measure (pass rate, tokens, time, tool calls). Defined now so a result cannot be argued into a win afterwards.

## 3. Write cases

- Each case is a real request with checks; the format is in [references/eval-format.md](references/eval-format.md).
- Prefer free checks (regex, file exists, tool used) and use a model grader only for what they cannot see (plain language, quality of a question).
- Anthropic suggests starting with 20 to 50 cases; start with the failures from step 1 and grow.
- Keep one **held-out case** written without reading the skill or guides, and do not tune against it. It catches overfitting to the known cases.

What to measure, by piece:

- **Plugin:** cases in `evals/cases/` from real requests. Example: "change the button's default color" is small: no worktree, no new spec file, one History line, under N tokens.
- **Skill:** new version against the previous one, plus trigger cases: requests that should load the skill and near misses that should not.
- **MCP server:** real questions with verifiable answers; accuracy, number of tool calls and tokens.

## 4. Baseline

Run the current version (or no plugin) in the same harness and with the same model as the comparison will use; a baseline from another harness measures the harness, not the change. `claude plugin eval` runs a no-plugin arm alongside the plugin arm. When you show the plan before running, name the baseline as its first run ("first, the current description, as the baseline"), so the person sees what each result is compared with.

## 5. The loop

1. Run and measure: pass rate, time, tokens, cost.
2. Met the bar? Stop: the cases become the regression suite.
3. Budget spent? Stop: show the best result and what is still failing.
4. Otherwise read the failing runs (the transcripts, not only the scores), make **one** change, and go back to 1. One change per round is what lets you say which change helped.

## Measurement rules

From the EDD of the particles form editor MCP (DEV-1006):

- **Two layers.** Model-free tests with scenarios described by meaning; and model-based runs with context-free generators, a judge that executes the scenario, and a negative control: a known good reference passes and a known bad one fails, or the judge is not trusted.
- **Record every round:** date, model, commit, uncommitted local changes, and the comparison with the baseline.
- **Pin the model** by exact version id, never an alias like `latest`, so two rounds use the same model.
- **Same harness** for baseline and comparison.
- **"Not worse" defined before running**, with 5 to 10 generations per case for comparisons, comparing median and range. Three runs are fine for a first look; decisions need more.
- **One cut per round.**
- **Text or tools the model reads change only with a measurement.** A blocking check is only for a verifiable defect; everything else is a suggestion.
- **One held-out case** (see step 3).
- **Batch by script with direct API calls** when you need many generations of one prompt or tool answer; it is cheaper and steadier than subagents. Whole-plugin behavior (skills firing, hooks, files written) runs through `claude plugin eval`.

Keep the round records in a run log next to the cases (for example `evals/runs.md`), one table row per round.

## Report

To the person: the bar, the baseline, the best round, and what still fails, in a short table. Name the model id and the cost spent. Nothing else.

## How to verify

- The bar and budget were written before the first run.
- Every round in the log has date, model id, commit and comparison.
- The negative control behaves as expected in each model-graded round.
- The held-out case was run and reported separately.

## Examples

1. **"Make handling-requests stop opening worktrees for small changes."** Acceptance: failures listed from real transcripts first; a case where a default-color change asserts no worktree and one History line; baseline run before the edit; one change per round within the agreed budget.
2. **"Does writing-stories trigger correctly?"** Acceptance: trigger cases ("add a story for the select") and near misses ("check the select's screen") run against the current description; the result reports both rates.
3. **"Compare two versions of our MCP's tool descriptions."** Acceptance: same questions, same pinned model, 5 or more generations each, median and range of accuracy, calls and tokens, reported against a bar set before running.

## Maintenance

- Sources: plugin spec, section "EDD"; [claude plugin eval docs](https://code.claude.com/docs/en/plugin-evals.md); [LangChain on EDD](https://www.langchain.com/blog/what-is-eval-driven-development); [Anthropic, demystifying evals](https://anthropic.com/engineering/demystifying-evals-for-ai-agents); [Hamel Husain, evals FAQ](https://hamel.dev/blog/posts/evals-faq/).
- Written 2026-12-12.
- Known limits: `claude plugin eval` field names in the reference were not checked against the installed version; model-graded checks cost money and vary, which is why comparisons need several generations.
