---
name: running-evals
description: Runs eval-driven development (EDD, test-driven development for AI behavior) for skills, agents, MCP servers, prompts and the whole plugin. Real failures first, a baseline, one change per round within a budget and a "not worse" bar set before running. Uses `claude plugin eval` for the plugin, `skill-evals.mjs` for a project skill (with and without it, trigger and near-miss rates) and `mcp-eval.mjs` for an MCP server (plain API loop, checker with controls, free replay, paired comparison). Use when the person asks to "measure", "eval", "benchmark", "compare versions", "check if the skill triggers", or to prove that a change to a skill, agent, MCP server or prompt helps, and as the measuring step of authoring-skills and building-mcp-servers. Not for unit or e2e tests of ordinary code, reviewing a diff (reviewing), writing or editing the skill or agent itself (authoring-skills), building the MCP server (building-mcp-servers), or the mechanical skill lint (authoring-skills).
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

- **Plugin:** cases in `dev/evals/cases/` from real requests. Example: "change the button's default color" is small: no worktree, no new spec file, one History line, under N tokens.
- **Skill:** new version against the previous one, plus trigger cases: requests that should load the skill and near misses that should not.
- **MCP server:** real questions with verifiable answers; accuracy, number of tool calls and tokens.

## Runners for a project's own pieces

The plugin's cases run with `claude plugin eval`. A project's skills and MCP servers have their own runners; both write rounds to the work folder, never into the repository, and record date, model, commit and uncommitted changes. Details, file formats and commands: [references/project-runners.md](references/project-runners.md).

- **A project skill** (`.claude/skills/<name>`): `node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" init <name>` writes cases from the skill's Examples (should load it and meet the acceptance) and from its "Not for" list (near misses to word as real requests), plus one held-out case. `run <name> --model <id> --baseline none` (or `--baseline <git ref>` for the previous version) runs each case through `claude -p` in a fresh worktree with project settings only, so the person's own plugins and memory stay out, and turns off in every arm the plugins in `evals.pluginsOff` (a list the project or the person's user file sets for anything that changes answers or tool output; when unset, context-mode, caveman, ponytail and mattpocock's skills); `--plugins-on <id>` keeps one for a run, and `evals.coreRules: false` or `--core-rules off` measures a skill without zero-friction's base rules; `compare` gives the trigger rate, how often it stays quiet on near misses, and the paired verdict.
- **An MCP server:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/mcp-eval.mjs" run <suite> --provider <anthropic|gemini|openai> --model <id>` runs the real tasks through a plain API loop (one fresh server per run, scripted user turns), grades them with the project's own checker, and refuses to run while the checker fails its controls. `replay` calls the tools again with the arguments a round recorded, with no model and no cost, and lists the answers the new code changes; `compare` gives the paired verdict.

## 4. Baseline

Run the current version (or no plugin) in the same harness and with the same model as the comparison will use; a baseline from another harness measures the harness, not the change. `claude plugin eval` runs a no-plugin arm alongside the plugin arm. When you show the plan before running, name the baseline as its first run ("first, the current description, as the baseline"), so the person sees what each result is compared with.

## 5. The loop

1. Run and measure: pass rate, time, tokens, cost.
2. Met the bar? Stop: the cases become the regression suite.
3. Budget spent? Stop: show the best result and what is still failing.
4. Otherwise read the failing runs (the transcripts, not only the scores), make **one** change, and go back to 1. One change per round is what lets you say which change helped.

## Measurement rules

From the EDD of the particles form editor MCP (DEV-1006), which measured with Haiku subagents for weeks, and from current practice:

- **Measure the model that serves the product, pinned.** A tool description that helps one model can hurt another; use the cheap model for a first look and the production model for the decision. Pin it by exact version id: a round on a moving name (`latest`, `gemini-flash-latest`, `haiku`) cannot be compared with a later one.
- **Same harness** for baseline and comparison (step 4).
- **A plain API loop, not agent subagents,** for MCP generations: subagents carry the harness's prompt and whatever plugins the person has installed (DEV-1006 found one plugin injecting its rules into every generator until it was removed), cost more, and measure the harness along with the tools.
- **Scripted user turns, not a simulated user,** for anything that decides: a model playing the user adds its own errors and variance. Keep simulated users for exploring.
- **"Not worse" is set before running (step 2), above the noise floor.** Run the baseline twice; a difference smaller than the gap between those two rounds is noise. With 3 runs per case a pass rate swings by tens of points: 3 are fine for a first look, and a decision takes 5 to 10 generations per case, comparing median and range over all cases at once (paired comparison), not case by case.
- **Two layers.** Model-free tests with scenarios described by meaning; and model-based runs with context-free generators, a judge that executes the scenario, and a negative control: a known good reference passes and a known bad one fails, or the judge is not trusted.
- **Record every round:** date, model, commit, uncommitted local changes, and the comparison with the baseline.
- **One cut per round** (step 5).
- **Text or tools the model reads change only with a measurement.** A blocking check is only for a verifiable defect; everything else is a suggestion.
- **One held-out case, never tuned against** (step 3).
- **Batch by script with direct API calls** when you need many generations of one prompt or tool answer; it is cheaper and steadier than subagents. Prompt caching of the tools and system prompt (the runner marks them) cuts repeated input; single-step calls such as a judge can also go through the Batch API at half price. Whole-plugin behavior (skills firing, hooks, files written) runs through `claude plugin eval`, a project skill through `skill-evals.mjs`.
- **Executable checks before a model judge,** and a judge only after it passes several known good and known bad references, not one of each.
- **Tune on known cases, decide on new ones:** cases tuned until they pass stop telling whether the next document works; add cases from new real requests each few rounds.

The rounds themselves (transcripts, outputs, grades) stay in the work folder, never in the repository. Only a summary with one row per round may be committed: `dev/evals/RESULTS.md` in this plugin, or a file the project chose next to its cases.

## Report

To the person: the bar, the baseline, the best round, and what still fails, in a short table. Name the model id and the cost spent. Nothing else.

## How to verify

- The bar and budget were written before the first run.
- Every round in the summary has date, model id, commit and comparison.
- The negative control behaves as expected in each model-graded round.
- The held-out case was run and reported separately.

## Examples

1. **"Make handling-requests stop opening worktrees for small changes."** Acceptance: failures listed from real transcripts first; a case where a default-color change asserts no worktree and one History line; baseline run before the edit; one change per round within the agreed budget.
2. **"Does writing-stories trigger correctly?"** Acceptance: trigger cases ("add a story for the select") and near misses ("check the select's screen") run against the current description; the result reports both rates.
3. **"Compare two versions of our MCP's tool descriptions."** Acceptance: same questions, same pinned model, 5 or more generations each, median and range of accuracy, calls and tokens, reported against a bar set before running.

## Maintenance

- Sources: plugin spec, section "EDD"; DEV-1006 rounds of 2026-12-02 to 2026-12-21 (summarized, read only); [Anthropic, writing tools for agents](https://anthropic.com/engineering/writing-tools-for-agents); [Anthropic, a statistical approach to model evals](https://www.anthropic.com/engineering/statistical-approach-to-model-evals); [tau2-bench, simulated user errors](https://arxiv.org/pdf/2506.07982); [Lost in Simulation](https://arxiv.org/abs/2601.17087); [tool preferences differ by model](https://arxiv.org/html/2505.18135v2); [MCPMark](https://arxiv.org/html/2509.24002v1); [claude plugin eval docs](https://code.claude.com/docs/en/plugin-evals.md); [LangChain on EDD](https://www.langchain.com/blog/what-is-eval-driven-development); [Anthropic, demystifying evals](https://anthropic.com/engineering/demystifying-evals-for-ai-agents); [Hamel Husain, evals FAQ](https://hamel.dev/blog/posts/evals-faq/).
- Written 2026-12-12; project runners added 2026-12-22.
- Known limits: `claude plugin eval` field names in the reference were checked against its docs on 2026-12-23, not against an installed CLI run; model-graded checks cost money and vary, which is why comparisons need several generations.
