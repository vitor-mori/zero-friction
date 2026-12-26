# zero-friction

A private plugin for Claude Code, also installable in Codex and Gemini CLI (paid Gemini API keys only since 2026-06-18; see Install), that picks the steps of a delivery by the size of the request. A small change goes straight from the request to a PR; only a large one gets questions, a plan, worktrees and a full review.

- One living spec per subject, in its own folder (`<area>/<subject>/spec.md`, plus `glossary.md` for its own terms), with a dated History table. A new request edits the existing spec.
- ADRs only for decisions that cross subjects.
- A delivery plan per delivery (`.zero-friction/deliveries/<id>/`), which is also the state file that agents, sessions and other models read to continue the work. It is deleted when the delivery closes.
- `handling-requests` routes every request and shows the path in one line before starting.
- The `run-delivery` workflow implements, checks and reviews outside the main session, so the main session only handles decisions and validation.
- Quality gates live in hooks (lint per file, checks on exit, read-only reviewer, worktree guard, report format).
- One PR per delivery, or a delivery branch when the git host is not connected.
- Settings in three layers: the plugin's defaults, the person's user file (their defaults for every project) and the project's file, which wins.
- After the setup briefing's yes, the add-ons (codegraph, RTK when chosen, ffmpeg for evidence videos, the stack packs' MCP servers) are installed and wired by script on Windows, macOS, Linux and in Claude Code on the web, for the project only where the tool allows it. In Claude Code on the web (Anthropic-hosted cloud sessions) the marketplaces a repository declares are not added: add this marketplace at claude.ai/customize/plugins, or no hook of the plugin runs there.
- The plugin declares no plugin dependencies: Claude Code refuses a plugin whose dependency is missing or turned off, losing every hook and skill. Setup installs the companion plugins (context-mode) instead, and evals turn off whatever `evals.pluginsOff` lists, so a round measures the change and not the person's other plugins.
- Worktrees get the main checkout's version of each per-folder plugin, never a newer one: context-mode keeps one `context.db` for all checkouts of a repository and migrates it forward, and an older copy then refuses it ("context.db schema is version 9, expected 6"). An update made in the main checkout reaches the worktrees at their next session start (or with `zf.mjs wt plugins`), which also drops the records of worktrees that are gone; `claude plugin update` run inside a worktree can answer "already at the latest version" and leave it behind, so update in the main checkout, or from any checkout with `wt.mjs plugins --update`, which runs it there and then aligns the worktrees. Use the scope the plugin has there (`claude plugin list` shows `project` or `local`). The database does not go back; to recover, update context-mode in the main checkout, as context-mode's own `ctx_doctor` says. To try another plugin version in one worktree, use `claude --plugin-dir`, or `worktree.plugins: false` (worktrees then keep their own installs).
- A step a decision record requires (an evaluation, a sign-off) can be a gate: `push.mjs` holds the push until it is recorded as done, and also asks for a full pass of `commands.fullCheck` on the tree it pushes.
- The exit gate checks what this session and each of its agents wrote, not the whole branch, and names once the records a change still owes; a delivery can also land staged on the current branch, still built, checked and reviewed apart.
- A delivery plan lives in the checkout the session works in: an issue's worktree (DEV-1006, inside or outside the repository) keeps its own plans on its branch, so they go into git with it when `deliveriesInGit` is on; block worktrees find the plan by its id, and a worktree that holds an open plan is never removed with it.
- Worktrees go in `worktree.dir`, inside or outside the repository, and one script (`wt.mjs`, reached from any agent through `.zero-friction/bin/zf.mjs`) creates, lists, moves, removes and prepares them with their own ports, so Claude Code, Codex and Gemini CLI share the same worktrees. Each new branch records where it started (an issue branch such as DEV-1006, not only the default branch), so commit, push and integrate count and fold the branch's own commits from there; a new worktree gets Claude Code's trust of the checkout it was made from, and the config of its start branch when the checkout was never set up.
- A worktree goes when its work is done: `wt.mjs finish` removes it and its local branch once nothing would be lost (clean, no open plan, its work in its base by content, on another branch or on a remote), `integrate.mjs` does it after integrating, and the one a session runs in is marked and removed at a session start an hour or more later, unless it was picked up again. Session start and the exit gate name the worktrees whose work already landed, so a session does not call the work done and leave them on the disk.
- Codex installs the plugin from the same marketplace and runs its hooks as they are, except the RTK rewrite: Codex takes a changed command only with `allow`, which would also approve it, so there the command runs unchanged; Gemini CLI gets an extension built from the plugin (`gemini-extension.mjs`). Both read `AGENTS.md` and the skills mirrored into `.agents/skills` (`other-agents.mjs`), and their hook input (Codex's `apply_patch`, Gemini's `BeforeTool`, `write_file`, ...) is read into Claude Code's shape, so the session start, write guard, per-file lint and exit checks hold in the three. `dev/agents/real-run.mjs` runs both CLIs against local model servers to prove it. Gemini CLI stopped serving Google AI Pro and Ultra and free Code Assist users on 2026-06-18 and works only with a paid Gemini API key; its successor, Antigravity CLI (`agy`), is not supported yet (see Install).
- What agents learn about the project goes into the project (skills, `AGENTS.md`), not into memory on one machine; `promoting-machine-memory` moves what is already there.
- An issue handed over is the request: its key names the delivery, and the issue gets a comment, the PR link or a new status at the moments the project chose, asked first unless the project said otherwise (`updating-issues`).
- Commit messages and PR titles follow the convention the project already uses (commitizen, commitlint, Nx Release, changesets, release-please, git-cliff or its own script), so the changelog built from them reads right; setup suggests one only when there is none.
- Work can be planned for later without an open delivery, a branch or an issue: one committed file per item in `docs/backlog/`, started with `backlog.mjs start` and removed in the PR that does it.
- Before the PR, at every size, `records.mjs` lists what the change owes beyond code (spec History in zero-friction's format and in any spec format the project already keeps, a decision record for a tool or workspace decision, changelog or migration buffer, usage skill, a stack skill line that names a changed file); the reviewer treats a missing one as a blocker unless the report says why it is not needed.
- "Ready" is a script's word, not the session's: `ready.mjs` lists what a delivery still lacks (open plan items, decisions not recorded, a block not done, the final review, records, new files without a folder or test of their own, and the evidence the config asks for: before and after per story, viewport and theme, pair images, note, video, with light shots equal to dark ones named, which means the theme never reached the page). The exit gate names a delivery that is not ready once per session and `push.mjs` holds its branch.
- The full check is part of "done": `ready.mjs` lists it until `commands.fullCheck` passed on the committed tree, and the exit gate names, once per branch and session, a committed tree it never passed on before the report can say "nothing pending". A class that reads like one of the project's own components in a file that never uses it (`model-chip` next to `mk-chip`) is named by `checks/reinvented.mjs`, the exit gate and the reviewer: the component is used, grown on the person's yes, or, when it lives in another repository, asked for in an issue.
- A check failure the person accepts as outside the work (it also fails without the change, to be fixed apart) is recorded with its reason, who decided and an end date (`known-failures.mjs`); the exit gate then accepts exactly those error lines, says once that they still fail, and blocks any new one, so the session stops looping on it.
- A tool swap or migration is never small: before choosing how, the flow reads the installed versions and what the workspace's orchestrator offers (in Nx, the plugin's executors, generators and migrations in `node_modules`), compares the published package before and after and asks about every manifest difference, and starts a decision record in the first delivery of a series. The session start names other checkouts on the same base with the files they changed, and stack skills copied from an older pack (with the plugin's newer copy to read).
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

Then ask Claude to set the project up (the `setting-up-projects` skill); it also installs context-mode, a companion plugin. Until then the plugin only injects its base rules. Setup turns on auto-update with `scripts/setup/enable-autoupdate.mjs`, which writes `"autoUpdate": true` on the marketplace in `.claude/settings.json`. Installed copies update only when `version` goes up, so bump it on every release in `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `package.json` (a test checks they match). For a private repo, background updates need git credentials that work without a prompt: `gh auth login` then `gh auth setup-git`, or an SSH key loaded in ssh-agent. `CLAUDE_CODE_PLUGIN_KEEP_MARKETPLACE_ON_FAILURE=1` keeps the last checkout when the update check fails ([host a marketplace](https://code.claude.com/docs/en/plugins/host-marketplace), read 2026-12-23).

In Codex (the hooks ask for trust once, in `/hooks`):

```bash
codex plugin marketplace add vitor-mori/zero-friction
codex plugin add zero-friction@zero-friction
```

In Gemini CLI, with the plugin installed in Claude Code or Codex, or a clone (`ZF_PLUGIN_ROOT`): `node .zero-friction/bin/zf.mjs gemini build --link` in a set-up project, or `node <plugin>/scripts/setup/gemini-extension.mjs build --link`. The extension finds the plugin each time it runs and refreshes its copy of the skills when the plugin's version changes. Since 2026-06-18 Gemini CLI works only with a paid Gemini API key ([Google's notice](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), 2026-05-19).

Antigravity CLI (`agy`), Gemini CLI's successor, is not supported yet. It has plugins (`agy plugin import gemini` imports a Gemini CLI extension), hooks (PreToolUse, PostToolUse, SessionStart, Stop) and reads `.agents/skills` and `AGENTS.md` by default ([migration guide](https://antigravity.google/docs/cli/gcli-migration/)), so the mirrored skills and `AGENTS.md` should already reach it; the hooks and an import of the extension are untested.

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
claude plugin eval . --eval-dir dev/evals/cases  # needs a signed-in Claude Code v2.1.269+
node dev/evals/run-local.mjs prepare all  # without one; rounds go to the work folder (dev/README.md)
```

Requires Node 20 or newer. The scripts have no dependencies.
