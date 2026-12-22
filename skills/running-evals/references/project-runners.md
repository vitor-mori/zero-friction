# Runners for a project's skills and MCP servers

## Contents

- Where rounds go
- Skills: skill-evals.mjs
- MCP servers: mcp-eval.mjs
- The checker and its controls
- Replay
- Reading a comparison
- Cost

## Where rounds go

`<ZF_WORK_DIR or system temp>/zero-friction/evals/<project>/skill-<name>/` and `.../mcp-<suite>/`, one folder per round with `results.json` and the transcripts. Cases live in the repository (`evals/skills/<name>/` and `evals/mcp/<suite>/`) because they are the regression suite; rounds do not.

## Skills: skill-evals.mjs

```text
evals/skills/<name>/cases/<case>/prompt.md        front matter: tags [trigger|near-miss|held-out|behavior], runs, max_turns, allowed_tools
evals/skills/<name>/cases/<case>/graders/<check>.md
```

Grader types: `skill_triggered` (`expect: true|false`), `regex` (`pattern`, `match: contains|not_contains`, `target: last_message|trace`), `tool_used` (`tool`, `min`, `max`), `file_exists` (`path` glob, `exists`), `shell` (`run`, exit 0 in the workspace), `llm` (the body is the criteria; graded through the Anthropic API with `--judge-model <id>`, skipped without it). The format follows `claude plugin eval` where the types overlap, so a case can move between the two.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" init <name>                 # cases from Examples and "Not for"
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" run <name> --model <id> --runs 3 --baseline none
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" run <name> --model <id> --runs 5 --baseline main   # against the version on main
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" compare <baseline round> <candidate round> --skill <name>
```

Each run gets a detached worktree at HEAD with the skill as the arm needs it (the working tree's, the ref's, or none) and without `evals/skills/`, so a run cannot read its graders. `claude -p` runs there with `--setting-sources project`: the person's user settings, plugins and memory stay out. Placeholder cases (`<!-- write: ... -->`) block the run until a person or agent writes them; the held-out case is written without reading SKILL.md.

## MCP servers: mcp-eval.mjs

```text
evals/mcp/<suite>/eval.json         { "server": { "command": "node", "args": ["dist/cli.js", "forms"] },
                                      "check": { "command": "node evals/mcp/<suite>/check.mjs {transcript}" },
                                      "controls": [{ "transcript": "controls/good.json", "expect": "pass" },
                                                   { "transcript": "controls/bad.json", "expect": "fail" }],
                                      "systemFile": "system.md", "useServerInstructions": true, "maxSteps": 30 }
evals/mcp/<suite>/cases/<id>.json   { "turns": ["Build the form from this description: ..."],
                                      "expect": [{ "type": "tool_used", "tool": "forms_done" }, { "type": "max_calls", "max": 40 }],
                                      "tags": ["held-out"] }
```

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/mcp-eval.mjs" controls evals/mcp/<suite>
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/mcp-eval.mjs" run evals/mcp/<suite> --provider gemini --model <exact id> --runs 5 --label baseline
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/mcp-eval.mjs" replay evals/mcp/<suite> --round <round>
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/mcp-eval.mjs" compare <baseline> <candidate> --suite evals/mcp/<suite>
```

Providers: `anthropic` (`ANTHROPIC_API_KEY`), `gemini` (`GEMINI_API_KEY`), `openai` (`OPENAI_API_KEY`, or `OPENAI_BASE_URL` for any server with the same API). The keys come from the environment only. `--effort` passes an effort level to Anthropic models; `--max-tokens` stops the round at a token budget.

Each run starts a new server process, sends the scripted turns one by one, and lets the model call tools until it answers without a call or reaches `maxSteps`. The transcript holds every call with its arguments and the server's answer, the final text and the tokens.

## The checker and its controls

The checker is the project's own code: it reads the transcript, rebuilds the result (for a form editor, the structure the last closing call returned), runs the scenarios against the real core and exits 0 when they pass. It may print `{ "score": 0.8 }` or `{ "passed": 8, "total": 10 }` on its last line for partial credit. Scenarios describe meaning ("a field that asks for the left eye's pressure"), never keys the model chooses.

Controls are transcripts with a known answer: at least one good result that must pass and one bad result that must fail. `run` stops before any model call when a control comes out wrong, because a checker that passes a bad result makes every score meaningless. Add a control each time the checker is fooled.

## Replay

`replay` calls the tools again with the arguments a recorded round used, against the current server, and lists the answers that changed. It costs nothing and catches server regressions (a closing call that now fixes, holds or asks, an error message that changed). It cannot tell whether a model would now call the tools differently, so a change to names, descriptions or answers the model reads still needs a model round.

## Reading a comparison

Per case: median and range of the score in each round, pass^k (the chance that k runs in a row pass), median tokens. Overall: the mean of the per-case differences with a 95% interval from a paired bootstrap over cases, against the margin agreed before running:

| Verdict | Meaning |
|---|---|
| better | the whole interval is above zero |
| not-worse | the interval's low end is above minus the margin |
| worse | the whole interval is below minus the margin |
| inconclusive | the interval crosses the margin: more runs or more cases |

Held-out cases are reported apart and stay out of the verdict. Warnings name a moving model name, uncommitted changes, different models in the two rounds, an untrusted checker and too few runs.

## Cost

Generations are most of the cost: runs × cases × tokens per run. Price one run first (`--runs 1` on one case) and multiply before agreeing the budget. The Anthropic provider marks tools and the system prompt for prompt caching, so steps after the first read them at a tenth of the price; Gemini caches implicitly. `replay` and `controls` are free.
