# zero-friction

A private Claude Code plugin that picks the steps of a delivery by the size of the request. A small change goes straight from the request to a PR; only a large one gets questions, a plan, worktrees and a full review.

- One living spec per subject, in its own folder (`<area>/<subject>/spec.md`, plus `glossary.md` for its own terms), with a dated History table. A new request edits the existing spec.
- ADRs only for decisions that cross subjects.
- A delivery plan per delivery (`.zero-friction/deliveries/<id>/`), which is also the state file that agents, sessions and other models read to continue the work. It is deleted when the delivery closes.
- `handling-requests` routes every request and shows the path in one line before starting.
- The `run-delivery` workflow implements, checks and reviews outside the main session, so the main session only handles decisions and validation.
- Quality gates live in hooks (lint per file, checks on exit, read-only reviewer, worktree guard, report format).
- One PR per delivery, or a delivery branch when the git host is not connected.

The full design is in [docs/SPEC.md](docs/SPEC.md) (Portuguese).

## Install

Inside the project, in a terminal:

```bash
claude plugin marketplace add mksglu/context-mode --scope project      # dependency's marketplace
claude plugin marketplace add <owner>/zero-friction --scope project
claude plugin install zero-friction@zero-friction --scope project
```

Then ask Claude to set the project up (the `setting-up-projects` skill). Until then the plugin only injects its base rules. Setup turns on auto-update with `scripts/setup/enable-autoupdate.mjs`, which writes `"autoUpdate": true` on the marketplace in `.claude/settings.json`. Installed copies update only when `version` in `.claude-plugin/plugin.json` goes up, so bump it on every release. For a private repo, background updates need `GITHUB_TOKEN` set.

## Layout

| Folder | What is there |
|---|---|
| `core/core.md` | The base rules, injected at session start |
| `skills/` | 25 skills: flow, quality and docs, building (including generating code and extracting generators), project |
| `agents/` | `implementer`, `reviewer`, `researcher` |
| `workflows/run-delivery.js` | The delivery workflow |
| `hooks/hooks.json` | Hook wiring; the scripts are in `scripts/hooks/` |
| `scripts/` | Deterministic steps the skills call; see [scripts/README.md](scripts/README.md) |
| `stacks/` | Ready-made stack skills (Nx, Angular, Spring Boot, Flutter, JS/TS lint and format, component workshops); setup copies the ones a project uses into its `.claude/skills/` |
| `templates/` | Config, spec, subject glossary, decision, plan, block and glossary templates copied by setup |
| `evals/` | EDD cases, fixtures and results |
| `tests/` | `node --test` suite for scripts, hooks and the workflow |

## Development

```bash
npm test                                  # scripts, hooks and workflow
node scripts/skills/lint-skill.mjs skills agents
claude plugin validate .
claude plugin eval evals/cases            # needs a signed-in Claude Code
```

Requires Node 20 or newer. The scripts have no dependencies.
