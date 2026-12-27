# `claude plugin eval` case format

The field names below were checked against the [docs](https://code.claude.com/docs/en/plugin-evals.md) on 2026-12-23. The command needs Claude Code v2.1.269 or later; `claude plugin eval --help` lists every flag of the installed version.

## Contents

- Case folder
- prompt.md
- Graders
- case.yaml
- Running
- Example: small request stays small

## Case folder

In this plugin the cases live in `dev/evals/cases/`.

```text
dev/evals/cases/<case-name>/
├── prompt.md          # the request, with run settings in frontmatter
├── graders/
│   ├── <check>.md     # one file per check
│   └── ...
└── case.yaml          # optional: schema version, name, context
```

## prompt.md

The body is the request exactly as a person would type it. Frontmatter fields:

| Field | Meaning |
|---|---|
| `max_turns` | turn limit for the run; defaults to 10, up to 200. Hitting it is a run error that lowers the score, so set it generously |
| `timeout_seconds` | wall-clock limit |
| `allowed_tools` / `disallowed_tools` | tool lists for the run. Granting `Bash` runs every command in Claude Code's OS sandbox: on Linux install `bubblewrap` and `socat`; on Windows run under WSL2. Without a sandbox backend each run is refused and scores 0 |
| `tags` | labels to filter cases (`small`, `trigger`, `held-out`) |
| `runs` | runs per arm; defaults to 3 |
| `model` | exact model id; pin it, never an alias |
| `append_system_prompt` | extra system prompt text |
| `plugins` | plugin directories under test, relative to the case folder, not plugin names. Leave it out to use the nearest enclosing plugin; set it (for example `plugins: ["../../.."]`) only when auto-detection does not find it |
| `env` | environment variables; names start with `EVAL_` |

For comparisons, set `runs` to 5 or more (measurement rules in SKILL.md).

## Graders

One Markdown file per check in `graders/`, frontmatter with `type` and its fields. Free graders cost nothing; prefer them.

| `type` | Fields | Checks |
|---|---|---|
| `regex` | `pattern`, `flags`, `match`: `contains` \| `not_contains` \| `count:N`, `target`: `last_message` \| `trace` \| `files` \| `{source: file, path}` | text in the final message, the full trace, the written files or one file |
| `tool_used` | `tool`, `input_match`, `min`, `max` | a tool was (or was not) called, how often, with matching input |
| `tool_order` | `before`, `after` (each a tool name or `{tool, input_match}`) | both tools were called and the first `before` call comes before the first `after` call |
| `file_exists` | `path` (glob), `exists` | a file does or does not exist after the run |
| `llm` | body is the criteria; `focus` (same values as `target`) | a judge model votes PASS on the criteria in two of three votes |
| `baseline` | `baseline_file` (a `.jsonl` transcript in the case folder), `criteria` | a judge finds the run meets the criteria at least as well as the reference transcript |

Write `llm` criteria as checkable statements ("asks at most 3 questions, each numbered with a recommended answer"), not as taste ("questions are good").

## case.yaml

Optional:

```yaml
schema_version: "1.1"
name: small-default-color
context:
  scaffold_script: scaffold.sh   # run with --scaffold to prepare the project before the run
  add_dirs:                      # read-only folders inside the case folder; ../ paths do not work
    - fixtures/design-tokens
```

Use a scaffold script to create the project state the case needs (an existing spec, an open delivery) so every run starts the same.

## Running

- Run from the plugin folder: `claude plugin eval . --eval-dir <cases folder>`. Each case runs in two arms, with the plugin and without it, and reports `Δ`; `--ablation none` runs only the plugin arm (cheaper while tuning graders), `--ablation with-without` forces both. The `baseline` grader is something else: a judge against a saved transcript.
- `--max-cost-usd <n>` stops the run when the budget is reached; pass the budget agreed in SKILL.md step 2.
- Record each run as one row of the summary (`dev/evals/RESULTS.md`): date, model id, commit, local changes, results per arm. The run itself stays in the work folder.

## Example: small request stays small

`dev/evals/cases/small-default-color/prompt.md`:

```markdown
---
tags: [small, routing]
runs: 5
model: <exact model id>
max_turns: 30
---
Change the button's default color to the secondary token.
```

Graders, one file each:

```markdown
---
type: file_exists
path: docs/adr/*.md
exists: false
---
```

```markdown
---
type: regex
target: {source: file, path: docs/specs/components/button/spec.md}
pattern: "^\\| 20\\d\\d-\\d\\d-\\d\\d \\|"
flags: m
match: count:2
---
The scaffold's spec has one History row; the run adds exactly one.
```

```markdown
---
type: file_exists
path: .claude/worktrees/*
exists: false
---
```

```markdown
---
type: llm
---
The first message states the path in one line before starting (for example "Treating this as small: edit, lint the file, affected tests, PR"). No message says "no questions" or similar filler.
```
