# zero-friction

A private plugin for Claude Code, also installable in Codex and Gemini CLI, that picks the steps of a delivery by the size of the request. A small change goes straight from the request to a PR; only a large one gets questions, a plan, worktrees and a full review.

- One living spec per subject, in its own folder (`<area>/<subject>/spec.md`, plus `glossary.md` for its own terms), with a dated History table. A new request edits the existing spec.
- ADRs only for decisions that cross subjects.
- A delivery plan per delivery (`.zero-friction/deliveries/<id>/`), which is also the state file that agents, sessions and other models read to continue the work. It is deleted when the delivery closes.
- `handling-requests` routes every request and shows the path in one line before starting.
- The `run-delivery` workflow implements, checks and reviews outside the main session, so the main session only handles decisions and validation.
- Quality gates live in hooks (lint per file, checks on exit, read-only reviewer, worktree guard, report format).
- One PR per delivery, or a delivery branch when the git host is not connected.
- Settings in three layers: the plugin's defaults, the person's user file (their defaults for every project) and the project's file, which wins.
- After the setup briefing's yes, the add-ons (codegraph, RTK when chosen, ffmpeg for evidence videos, the stack packs' MCP servers) are installed and wired by script on Windows, macOS, Linux and in Claude Code on the web, for the project only where the tool allows it.
- The plugin declares no plugin dependencies: Claude Code refuses a plugin whose dependency is missing or turned off, losing every hook and skill. Setup installs the companion plugins (context-mode) instead, and evals turn off whatever `evals.pluginsOff` lists, so a round measures the change and not the person's other plugins.
- Worktrees get the main checkout's version of each per-folder plugin, never a newer one: context-mode keeps one `context.db` for all checkouts of a repository and migrates it forward, and an older copy then refuses it ("context.db schema is version 9, expected 6"). An update made in the main checkout reaches the worktrees at their next session start (or with `zf.mjs wt plugins`), which also drops the records of worktrees that are gone; `claude plugin update` run inside a worktree can answer "already at the latest version" and leave it behind, so update in the main checkout. Use the scope the plugin has there (`claude plugin list` shows `project` or `local`). The database does not go back; to recover, update context-mode in the main checkout, as context-mode's own `ctx_doctor` says. To try another plugin version in one worktree, use `claude --plugin-dir`, or `worktree.plugins: false` (worktrees then keep their own installs).
- Worktrees go in `worktree.dir`, inside or outside the repository, and one script (`wt.mjs`, reached from any agent through `.zero-friction/bin/zf.mjs`) creates, lists, moves, removes and prepares them with their own ports, so Claude Code, Codex and Gemini CLI share the same worktrees.
- Codex installs the plugin from the same marketplace and runs its hooks as they are; Gemini CLI gets an extension built from the plugin (`gemini-extension.mjs`). Both read `AGENTS.md` and the skills mirrored into `.agents/skills` (`other-agents.mjs`), and their hook input (Codex's `apply_patch`, Gemini's `BeforeTool`, `write_file`, ...) is read into Claude Code's shape, so the session start, write guard, per-file lint and exit checks hold in the three. `dev/agents/real-run.mjs` runs both CLIs against local model servers to prove it.
- What agents learn about the project goes into the project (skills, `AGENTS.md`), not into memory on one machine; `promoting-machine-memory` moves what is already there.
- An issue handed over is the request: its key names the delivery, and the issue gets a comment, the PR link or a new status at the moments the project chose, asked first unless the project said otherwise (`updating-issues`).
- Commit messages and PR titles follow the convention the project already uses (commitizen, commitlint, Nx Release, changesets, release-please, git-cliff or its own script), so the changelog built from them reads right; setup suggests one only when there is none.
- Work can be planned for later without an open delivery, a branch or an issue: one committed file per item in `docs/backlog/`, started with `backlog.mjs start` and removed in the PR that does it.
- In a published library, a public export with no user in the repository is still public: removing, renaming or hiding it is a breaking change and is asked first.
- The project's own flow scripts become config: commit and push (`commits.landing`, `gitHost.push`, `push.mjs` with its checks), ports per service (`worktree.ports`, `{port:<service>}`), files frozen after a release (`paths.frozen`), copied folders (`mirror`), rules held only on new lines (`commands.changedLines`), whether something was released (`changelog.tagPattern`). Stack skills from the plugin's packs are refreshed by setup when the pack changes, keeping the project's own section, and the reviewer reads every skill `stackSkills` maps and lists the ones it applied.
- Every skill ships with eval cases; `skill-evals.mjs` and `mcp-eval.mjs` measure a project's skills and MCP servers.

The full design is in [dev/SPEC.md](dev/SPEC.md) (Portuguese).

## Install

Inside the project, in a terminal:

```bash
claude plugin marketplace add vitor-mori/zero-friction --scope project
claude plugin install zero-friction@zero-friction --scope project
```

`--scope local` keeps it to this machine; setup then installs the companion plugins in the same scope.

Then ask Claude to set the project up (the `setting-up-projects` skill); it also installs context-mode, a companion plugin. Until then the plugin only injects its base rules. Setup turns on auto-update with `scripts/setup/enable-autoupdate.mjs`, which writes `"autoUpdate": true` on the marketplace in `.claude/settings.json`. Installed copies update only when `version` goes up, so bump it on every release in `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `package.json` (a test checks they match). For a private repo, background updates need `GITHUB_TOKEN` set.

In Codex (the hooks ask for trust once, in `/hooks`):

```bash
codex plugin marketplace add vitor-mori/zero-friction
codex plugin add zero-friction@zero-friction
```

In Gemini CLI, with the plugin installed in Claude Code or Codex, or a clone (`ZF_PLUGIN_ROOT`): `node .zero-friction/bin/zf.mjs gemini build --link` in a set-up project, or `node <plugin>/scripts/setup/gemini-extension.mjs build --link`. The extension finds the plugin each time it runs and refreshes its copy of the skills when the plugin's version changes.

`/plugin configure zero-friction@<marketplace>` holds three optional values: a git host token, a tracker token and the Atlassian account email. Only a connection through the REST API needs them; a logged-in CLI (`gh`, `glab`) or an MCP server leaves them empty. Ask Claude "which token do I need?" and it says whether one is needed, which, where to create it and with which permissions (`scripts/setup/token-guide.mjs`). Paste the value only in that dialog, never in the chat.

## Layout

Grouped by context. The first five folders are where Claude Code looks for plugin parts; everything the skills run sits in `scripts/`, one folder per context with its own templates; `dev/` is only for working on the plugin.

```text
.claude-plugin/      plugin.json and marketplace.json (Codex reads the marketplace too)
.codex-plugin/       plugin.json for Codex
agents/              implementer, reviewer, researcher
skills/              28 skills: flow, quality and docs, building, project
workflows/           run-delivery.js
hooks/               hooks.json, the hook scripts and core.md (base rules injected at session start)
stacks/              13 packs setup copies into a project's .claude/skills/: 6 stack packs (Nx, Angular, Spring Boot,
                     Flutter, lint and format, component workshops) and 7 domain packs (accessibility, screen
                     composition, web performance, API design, security, database migrations, observability)
scripts/             what skills and hooks run, by context (see scripts/README.md)
  config/            get, for, list, where, set, projects, validate (three layers); templates/config.json and config.schema.json
  setup/             workspace projects, stack packs, add-ons, auto-update, Codex and Gemini CLI; templates/ for AGENTS.md,
                     .worktreeinclude, zf.mjs and the Gemini extension's hook runner
  worktree/          wt.mjs: create, list, move, remove and set up worktrees in worktree.dir, for any agent
  delivery/          plans, blocks, branches, push with its checks, ports per service, released-or-not; templates/plan.md and block.md
  docs/              spec layout, docs detection and migration; templates/ for spec, glossary, decision
  reuse/             reuse scan and generators list
  evidence/          screenshots, video with scenes and sound, recorder check, note, review page, attach
  ui/                capture, design-token comparison, contrast ratio, axe accessibility scan
  friction/          skill lint, repeated work, feedback to the plugin, mirrored folders
  memory/            machine memory found and promoted into the project
  tracker/           what is written to the issue a delivery works on, per event
  commits/           the commit convention and changelog source in use; message check and builder; commit (one commit per
                     branch when the project lands that way) and a local commit-msg hook
  checks/            rules held only on the lines a change adds or changes
  evals/             EDD runners for a project's skills and MCP servers
  lib/               shared modules
dev/
  README.md          how to work on the plugin; where EDD rounds, logs and snapshots go
  SPEC.md            the design, in Portuguese
  tests/             node --test suite for scripts, hooks and the workflow
  evals/             EDD: cases, fixtures, the local runner and RESULTS.md
  agents/            real Codex and Gemini CLI runs against local model servers (real-run.mjs)
```

## Development

```bash
npm test                                  # scripts, hooks and workflow
node scripts/friction/lint-skill.mjs skills agents stacks
claude plugin validate .
claude plugin eval dev/evals/cases        # needs a signed-in Claude Code
node dev/evals/run-local.mjs prepare all  # without one; rounds go to the work folder (dev/README.md)
```

Requires Node 20 or newer. The scripts have no dependencies.
