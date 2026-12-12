# `claude plugin eval` case format

The field names below are as known on 2026-12-12. Check them against `claude plugin eval --help` (and the [docs](https://code.claude.com/docs/en/plugin-evals.md)) before relying on them; the command is new and may change.

## Contents

- Case folder
- prompt.md
- Graders
- case.yaml
- Running
- Example: small request stays small

## Case folder

```text
evals/cases/<case-name>/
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
| `max_turns` | turn limit for the run |
| `timeout_seconds` | wall-clock limit |
| `allowed_tools` / `disallowed_tools` | tool lists for the run |
| `tags` | labels to filter cases (`small`, `trigger`, `held-out`) |
| `runs` | runs per arm; defaults to 3 |
| `model` | exact model id; pin it, never an alias |
| `append_system_prompt` | extra system prompt text |
| `plugins` | plugins loaded in the plugin arm |
| `env` | environment variables; names start with `EVAL_` |

For comparisons, set `runs` to 5 or more (measurement rules in SKILL.md).

## Graders

One Markdown file per check in `graders/`, frontmatter with `type` and its fields. Free graders cost nothing; prefer them.

| `type` | Fields | Checks |
|---|---|---|
| `regex` | `pattern`, `flags`, `match`: `contains` \| `not_contains` \| `count:N`, `target`: `last_message` \| `trace` \| `files` \| `{source: file, path}` | text in the final message, the full trace, the written files or one file |
| `tool_used` | `tool`, `input_match`, `min`, `max` | a tool was (or was not) called, how often, with matching input |
| `tool_order` | (order of tools) | tools were called in the given order |
| `file_exists` | `path` (glob), `exists` | a file does or does not exist after the run |
| `llm` | body is the criteria | a model grades the run against the criteria in the body |
| `baseline` | (see `--help`) | compares the plugin arm with the no-plugin baseline arm |

Write `llm` criteria as checkable statements ("asks at most 3 questions, each numbered with a recommended answer"), not as taste ("questions are good").

## case.yaml

Optional:

```yaml
schema_version: "1.1"
name: small-default-color
context:
  scaffold_script: scaffold.sh   # run with --scaffold to prepare the project before the run
add_dirs:
  - ../fixtures/design-tokens
```

Use a scaffold script to create the project state the case needs (an existing spec, an open delivery) so every run starts the same.

## Running

- Each case runs in two arms: with the plugin and the no-plugin baseline.
- `--max-cost-usd <n>` stops the run when the budget is reached; pass the budget agreed in SKILL.md step 2.
- Record each run in the run log: date, model id, commit, local changes, results per arm.

## Example: small request stays small

`evals/cases/small-default-color/prompt.md`:

```markdown
---
tags: [small, routing]
runs: 5
model: <exact model id>
max_turns: 30
plugins: [zero-friction]
---
Change the button's default color to the secondary token.
```

Graders, one file each:

```markdown
---
type: file_exists
path: docs/decisions/*.md
exists: false
---
```

```markdown
---
type: regex
target: {source: file, path: docs/specs/components/button.md}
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
