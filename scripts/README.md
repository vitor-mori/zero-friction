# Scripts

Node 20+ ES modules with no dependencies. Skills call them with `node "${CLAUDE_PLUGIN_ROOT}/scripts/<dir>/<name>.mjs"`. Every script prints a short human summary by default and JSON with `--json`, and exits non-zero only when the caller has to act.

All scripts find the project root by walking up from the current directory to the first folder that holds `.zero-friction/config.json`, falling back to the git root. Settings come from that config, merged over `templates/config.json`.

## Hooks (`scripts/hooks/`)

Wired in `hooks/hooks.json`. Each reads the hook JSON on stdin.

| Script | Event | What it does |
|---|---|---|
| `session-start.mjs` | SessionStart | Injects `core/core.md`, open deliveries (age, stale ones, pending decisions), a "not set up" line when there is no config, and a hint when other doc formats are found. Stays under 10,000 characters. |
| `lint-file.mjs` | PostToolUse on Edit, Write, MultiEdit | Runs `commands.formatFile` and `commands.lintFile` for the edited file (glob → command, `{file}` placeholder). Lint failure exits 2 so Claude sees the error. No config, no match: does nothing. |
| `exit-gate.mjs` | Stop, SubagentStop | Lists changed files with git and runs `commands.affectedChecks` (`{files}` placeholder). Failure blocks the stop with the error, up to `maxGateAttempts` per session; then it lets the stop through with a warning. Skips read-only agents and turns with no changes. |
| `write-guard.mjs` | PreToolUse | Denies Edit/Write and writing shell commands for `reviewer` and `researcher`; denies writes outside the worktree when the session runs inside `.claude/worktrees/<name>`; with `protectMainCheckout`, denies `implementer` writes in the main checkout. |
| `worktree-create.mjs` | WorktreeCreate (or `--name <n>` from a workflow agent) | Creates `.claude/worktrees/<name>` on branch `worktree-<name>`, copies `.worktreeinclude` matches, writes `.zf-slot` with a slot number and ports, runs `worktree.install`, prints the path. |
| `report-format.mjs` | SubagentStop | Rejects a zero-friction agent's final report when required sections are missing (see agents). |

## Deliveries (`scripts/delivery/`)

| Command | What it does |
|---|---|
| `init-delivery.mjs <id> "<title>" [--specs a,b] [--blocks x,y]` | Creates `.zero-friction/deliveries/<id>/plan.md` and one `<block>.md` per block from the templates. Prints the folder path. |
| `status.mjs [--json]` | Lists open deliveries: title, age in days, stale flag, items done/total, block statuses, pending decisions. |
| `merge-block-states.mjs <id>` | Writes the "State" section of `plan.md` from the block files (summary, pending decisions, next step). |
| `close-plan.mjs <id> [--force]` | Refuses while items are open or decisions are pending (unless `--force`); prints the history lines to add to the specs (JSON with `--json`) and deletes the delivery folder (`git rm` when tracked). |
| `close-plan.mjs --check` | Exits 1 when any delivery folder is still committed or staged. Run before opening a PR. |
| `assemble-delivery.mjs <id> --branches a,b [--base main]` | Creates or updates branch `delivery/<id>` in its own worktree (`.claude/worktrees/delivery-<id>`) and merges each block branch; the main checkout is not switched. Stops at the first conflict and lists its files. |
| `integrate.mjs <branch> [--base main] [--message "..."] [--confirm]` | Branch-only mode: squash-merges the delivery branch into the base. Without `--confirm` it only prints what it would do. |
| `ports.mjs [--json]` | Prints the slot and ports of the current worktree (slot 0 in the main checkout). |

Block file format, written only by the agent that owns the block:

```markdown
# Block: <name>

Status: pending | in-progress | done | needs-decision | failed
Summary: <2-3 sentences>
Pending decisions: none | <numbered list on the following lines, each with a recommendation>
Next step: <one line>
Files: <comma-separated paths>
Public API changed: no | yes: <what>
```

## Setup (`scripts/setup/`)

| Command | What it does |
|---|---|
| `enable-autoupdate.mjs [--repo owner/name \| --path dir] [--marketplace name]` | Sets `autoUpdate: true` on the zero-friction marketplace in `.claude/settings.json`, declares the context-mode marketplace and enables both plugins. Keeps every other setting, and leaves a plugin the person disabled as disabled. |

## Docs (`scripts/docs/`)

| Command | What it does |
|---|---|
| `detect-docs.mjs [--json]` | Detects OpenSpec, mattpocock, Spec Kit and custom doc folders and counts what each holds. |
| `migrate-docs.mjs --plan [--format f]` | Writes a proposed mapping to `.zero-friction/migration.json` and prints it. Nothing else is written. |
| `migrate-docs.mjs --apply [--mapping file]` | Executes an approved mapping. Each entry is `{source, target, kind}` with kind `spec`, `history`, `plan`, `decision`, `glossary`, `delete` or `keep`. |

## Skills (`scripts/skills/`)

| Command | What it does |
|---|---|
| `lint-skill.mjs <path...> [--json]` | Checks SKILL.md and agent files: under 500 lines, frontmatter with name and description, gerund name, "Not for" in the description, one-level reference links, a table of contents in references over 100 lines, no all-caps ALWAYS/NEVER/MUST. |
| `find-repeated-work.mjs [--dir <sessions>] [--json]` | Reads Claude Code session logs (`~/.claude/projects/<project>/*.jsonl` by default) and lists repeated shell commands and repeated questions. |

## Friction feedback (`scripts/feedback/`)

| Command | What it does |
|---|---|
| `send-feedback.mjs record --pattern --piece --where --scope local\|generalizable` | Appends an item (FF-n) to `.zero-friction/friction-feedback.md`. |
| `send-feedback.mjs pending [--json]` | Lists generalizable items not sent yet. |
| `send-feedback.mjs send --items --title --body-file [--repo]` | Opens one issue in the plugin repository with the approved text through `gh` and marks the items (exit 0). Without a signed-in `gh`, prints the GitHub MCP fields and a prefilled link (exit 3) and marks nothing. |
| `send-feedback.mjs mark --items (--url \| --link)` | Marks items sent through the MCP, or handed over as a link. |

## UI, evidence, design system

| Command | What it does |
|---|---|
| `ui/capture.mjs (--story <id> \| --url <url>) [--width 1280] [--out file.png]` | Opens the page with Playwright, takes a screenshot, collects console errors, prints the direct link. Exits 3 when Playwright is not installed. |
| `evidence/collect.mjs <id> <file...> [--note "..."]` | Copies screenshots or videos into `.zero-friction/evidence/<id>/` and updates its `index.md`. |
| `design-system/compare-tokens.mjs [--tokens file] [--json]` | Compares the DS tokens with the CSS custom properties in `designSystem.styleGlobs` and finds raw colors. Divergences already listed in a spec's "DS divergences" table are skipped. Exits 1 on new findings. |

## Stacks (`scripts/stacks/`)

| Command | What it does |
|---|---|
| `detect-stacks.mjs [--json] [--root <dir>]` | Read-only. Matches the project against every `stacks/*/stack.json` (files, package dependencies, file contents) and lists the packs that apply with the signal that matched. Skips dependencies, build output and worktrees. |
| `install-stack-skills.mjs [--skills a,b] [--fill f.json] [--drafts dir] [--force] [--dry-run]` | The only way setup writes `.claude/skills/` (Claude Code asks approval for its own Write/Edit there, so headless runs would fail). Copies the chosen packs (without `stack.json`), fills each one's "## This project" section from `--fill` (`{"<skill>": "<markdown>"}`), installs the from-scratch skills in `--drafts` (one folder each, with a `SKILL.md`) and removes that folder once all are in. Each skill is written beside its target and swapped in, so no empty folder is left; an empty folder counts as not installed. Keeps a skill the project already has unless `--force`, and prints the suggested `stackSkills` map from each pack's default globs. Exits 1 on an unknown pack or bad input, 3 while a `<!-- setup:` placeholder is left. |
| `check-stack-skills.mjs [--json]` | Read-only. Checks that every name in `stackSkills` has a `.claude/skills/<name>/SKILL.md` with no placeholder left, and lists empty skill folders. Prints the exact command that fixes each pending skill. Exits 1 when something is pending, 2 without a config. |
