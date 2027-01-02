<img src=".claude-plugin/icon.png" width="96" alt="zero-friction icon: a green Z with speed lines">

# zero-friction

A plugin for Claude Code, also installable in Codex and Gemini CLI, that picks the steps of a delivery by the size of the request. A small change goes straight from the request to a pull request (PR); only a large one gets questions, a plan, worktrees and a full review.

## What it does

- Sizes every request and shows the path in one line before starting (`handling-requests`); the person can change it with a word.
- Keeps one living spec per subject (`<area>/<subject>/spec.md`, with its own `glossary.md` and a dated History table), and decision records (ADRs, architecture decision records) only for decisions that cross subjects.
- Writes one plan per delivery (`.zero-friction/deliveries/<id>/`), which is also the state other agents, sessions and models read to continue; it is deleted when the delivery closes. Work for later goes to a committed backlog.
- Runs implementation, checks and review outside the main session (`run-delivery`), and lands the work as a PR, a delivery branch, or staged changes on the current branch.
- Holds quality in hooks (per-file lint, exit checks, read-only reviewer, worktree guard, report format), and lets scripts, not the session, say when a delivery is ready (`records.mjs`, `ready.mjs`, the full check).
- Creates worktrees in one configurable folder, each with its own ports, for Claude Code, Codex and Gemini CLI alike, and removes them when their work has landed.
- Turns the project's own flow into config (commit convention, push checks, ports per service, frozen files, mirrored folders, what to write on the issue), in three layers: plugin defaults, the person's user file, the project's file.
- Sets the project up once, on any stack: stack and domain packs, a researched skill with caveats and a check for each for every part no pack covers (`detect-context.mjs`), the connections it is missing (design, API contract, CI, logs, hosting), add-ons (context-mode, codegraph, RTK, ffmpeg, the packs' MCP servers, which give agents tools through the Model Context Protocol), and EDD runners (eval-driven development: measure an AI piece before and after a change) for the project's skills and MCP servers. Skills the plugin writes for a project ship with eval cases.

- In Claude Code, shows plan limits, context, model, effort, the open delivery and plugins that failed to load on two lines above the prompt, outside the conversation; a press on each opens what it talks about ([Mods](#mods-claude-code-only)).

The full design is in [dev/SPEC.md](dev/SPEC.md) (Portuguese), and the rule every change to the plugin is held against is [dev/PRINCIPLES.md](dev/PRINCIPLES.md); every script is in [scripts/README.md](scripts/README.md).

## Install

Inside the project, in a terminal:

```bash
claude plugin marketplace add vitor-mori/zero-friction --scope project
claude plugin install zero-friction@zero-friction --scope project
```

`--scope local` keeps it to this machine; setup then installs the companion plugins in the same scope.

Then ask Claude to set the project up (the `setting-up-projects` skill); it also installs context-mode, a companion plugin. Until then the plugin only injects its base rules. Setup turns on auto-update with `scripts/setup/enable-autoupdate.mjs`, which writes `"autoUpdate": true` on the marketplace in the committed `.claude/settings.json`, so it reaches every teammate; the setup briefing names it, and `addons.plugins.skip` leaves it out. A private fork needs git credentials that work without a prompt for background updates: `gh auth login` then `gh auth setup-git`, or an SSH key loaded in ssh-agent. `CLAUDE_CODE_PLUGIN_KEEP_MARKETPLACE_ON_FAILURE=1` keeps the last checkout when the update check fails ([host a marketplace](https://code.claude.com/docs/en/plugins/host-marketplace), read 2026-12-23).

In Claude Code on the web (Anthropic-hosted cloud sessions), the marketplaces a repository declares are not added: add this marketplace at claude.ai/customize/plugins, or no hook of the plugin runs there.

`/plugin configure zero-friction@<marketplace>` holds three optional connection values (a git host token, a tracker token and the Atlassian account email) and a switch for each [mod](#mods-claude-code-only). Only a connection through the REST API needs the first three; a logged-in CLI (`gh`, `glab`) or an MCP server leaves them empty. Ask Claude "which token do I need?" and it says whether one is needed, which, where to create it and with which permissions (`scripts/setup/token-guide.mjs`). Paste the value only in that dialog, never in the chat.

The plugin declares no plugin dependencies on purpose: Claude Code refuses a plugin whose dependency is missing or turned off, and every hook and skill would be lost. Setup installs the companions instead.

### Updating the plugin

With auto-update on, new versions arrive by themselves. To take one now:

```bash
claude plugin marketplace update zero-friction
claude plugin update zero-friction@zero-friction --scope local    # in the main checkout; --scope project if `claude plugin list` says so
node .zero-friction/bin/zf.mjs plugin --apply                      # in each repository: brings every checkout's record to it
```

`zf.mjs plugin` is `scripts/setup/plugin-sync.mjs`: without `--apply` it only lists the records and what it would change, and `--all` covers every repository with a record on this machine, from any folder. A worktree's own record left behind is harmless while the main checkout has the newest: a session there loads the main checkout's record, and the worktree's catches up at its next session start (the dry run marks it "aligned at next session start"). Each WSL distro, and Windows itself, is a separate machine with its own Claude Code and its own records: update in each one you use. A session already running, a session reached over Remote Control included, keeps the version it loaded until a new session starts there.

### Other agents

**Codex** installs the plugin from the same marketplace and runs its hooks as they are:

```bash
codex plugin marketplace add vitor-mori/zero-friction
codex plugin add zero-friction@zero-friction
```

Trust the hooks in `/hooks`. Codex ties that trust to each hook's hash, and a plugin update that changes a script needs a new review, so trust them again after each update ([Codex hooks](https://learn.chatgpt.com/docs/hooks.md), read 2026-12-26). The RTK rewrite does not run in Codex: Codex takes a changed command only with `allow`, which would also approve it.

**Gemini CLI** gets an extension built from the plugin. With the plugin installed in Claude Code or Codex, or a clone (`ZF_PLUGIN_ROOT`), run `node .zero-friction/bin/zf.mjs gemini build --link` in a set-up project, or `node <plugin>/scripts/setup/gemini-extension.mjs build --link`. The extension finds the plugin each time it runs and refreshes its copy of the skills when the plugin's version changes. Since 2026-06-18 Gemini CLI works only with a paid Gemini API key ([Google's notice](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), 2026-05-19).

Both read `AGENTS.md` and the skills mirrored into `.agents/skills` (`other-agents.mjs setup`), and reach the plugin's scripts through `.zero-friction/bin/zf.mjs`. Their hook input is read into Claude Code's shape, so the session start, write guard, per-file lint and exit checks hold in the three. `dev/agents/real-run.mjs` runs both CLIs against local model servers to prove it.

Antigravity CLI (`agy`), Gemini CLI's successor, is not supported yet. It has plugins (`agy plugin import gemini` imports a Gemini CLI extension), hooks (PreToolUse, PostToolUse, SessionStart, Stop) and reads `.agents/skills` and `AGENTS.md` by default ([migration guide](https://antigravity.google/docs/cli/gcli-migration/)), so the mirrored skills and `AGENTS.md` should already reach it; the hooks and an import of the extension are untested.

## How to use

Talk to Claude as you would to a teammate; the plugin picks the skill.

- **"Set this project up."** Setup reads the project, then asks everything at once in one briefing, each item with a recommended answer, so one "yes" accepts all. The config, the skills and the add-ons come after that yes.
- **Plain requests:** "make the button's default color darker", "add a clear button to the select". The first line of the reply is the path, for example "Treating this as small: edit, lint, affected tests, one History line in the button spec, PR." Answer "medium", "no PR" or "show me each step" to change it.
- **"Pick up DEV-123"** (a key or a link): the issue is the request. Its key names the delivery, and the issue gets a comment, the PR link or a new status only as the project chose, asked first unless it chose otherwise (`updating-issues`).
- **"What's assigned to me?"** lists your issues that have no spec, plan or PR yet, with a recommendation for each (`picking-up-issues`).
- **"Plan it for later"** writes a backlog item in `docs/backlog/` and stops; "start the backlog item X" opens it as a delivery.
- **"Open PR 123 here"** (`/zero-friction:opening-prs 123`; a number, a URL or a branch): a pull request made in the cloud opens on your machine. Its branch goes to a worktree, the dependencies are installed, VS Code opens on the folder, and the playground or Storybook starts and opens in your browser; from WSL, the Windows ones. Your own checkout stays as it is, and code someone else wrote runs only after your yes.

Where things end up:

- The plan of a medium or large request is `.zero-friction/deliveries/<id>/plan.md`, in the checkout the session works in (the main checkout or an issue's worktree). It holds the items, the decisions and the state; when the delivery closes, its summary becomes a History row in each spec it touched and the folder is deleted.
- The code lands as one PR per delivery on the git host, opened after the checks, `records.mjs` and `ready.mjs` pass; the merge waits for your OK. Without a connected git host, the work waits on branch `delivery/<id>` and `integrate.mjs` takes it onto the base after your OK. Ask for it "staged on this branch" and it lands as staged changes, with no commit.
- Screenshots and videos go to the delivery's `evidence/` folder and are attached to the issue or the PR at the end.

## Mods (Claude Code only)

Two lines above the prompt, outside the conversation: the figures that move, then what the session works on.

```text
5h ███░░░░░░░ 28% ↻ 25m │ 7d ███████░░░ 78% ↻ 17h 25m │ Context █░░░░░░░░░ 64k/1M 6%
Branch master │ Model opus-5-6 │ Effort high │ Delivery DEV-9 1/3, 1 to decide
```

A press on a part opens what it talks about, with the mouse or from the keyboard (ctrl+x tab, then the arrows and Enter):

| Item (`userConfig` field) | Default | Shows | A press opens |
|---|---|---|---|
| `mods_failed_plugins` | on | Plugins, and the MCP servers they bring, that failed to load (needs Claude Code 2.1.333) | `/plugin errors` |
| `mods_usage` | on | Share used of the 5-hour and 7-day limits and the time to the reset; a model's own weekly limit is only in `/usage`. `~` marks the last reading of any session, shown until this one gets a reply | The details pane |
| `mods_context` | on | Context in use, its size and share, measured as `/context` does | The details pane, which breaks it down by category without adding to the chat |
| `mods_flow` | on | The delivery open in this checkout (items done, decisions waiting for you) and the agents running | The details pane; an agent's conversation, then the next one's, then back |
| `mods_branch` | on | Branch and worktree; with an agent's conversation on screen, the agent's | |
| `mods_model` | on | Model and effort | `/model`, `/effort` |
| `mods_cost` | off | The session's cost, an estimate at API prices and not a charge on a subscription; always in the details pane | |
| `mods_suggestions` | on | At most one notice a week, never twice for the same command: a command you run often is already on the lines, or could be a mod (needs 2.1.333). Off, the prompt history is not read and `/zf` has no list of commands | |

Shares are green, yellow from 75% and red from 90%; model and effort go from green (light) to orange or red (heavy); a delivery is yellow when it waits for you. The desktop app shows branch, model and effort itself, so the lines leave them out there. The effort comes from your settings until the first reply, `default` when nothing is set there; a pick that changes nothing in the settings, such as one for this session alone, shows with the next reply. A model without effort shows none.

`/zf` opens the settings: each item, and your most used commands, which a press writes in the prompt box. It opens with the keyboard when the prompt box is empty: arrows, Enter and Esc. `/zf details` opens the details pane. The items are in `/config` too, and a change holds at once and for every session. Where no pane can open (`claude -p`), `/zf` answers in text. Your own status line is not touched. An item with nothing to say takes no room; a narrow window loses the bars first, then the labels, then whole items, and with one row to spare both lines share it. With every item off, only `/zf` is left.

Ask Claude "make a mod for /x" for one of your own (`making-mods`): it starts from the commands you type most, checks that nothing already does it, and keeps the mod in `~/.claude/skills/`, where every session loads it.

Codex and Gemini CLI have no mods and never load these; the `making-mods` skill says so there.

## Failure reports (opt-in)

Off unless you turn it on, on your own machine: `node .zero-friction/bin/zf.mjs config set telemetry.enabled true --user` from any project set up with the plugin, or answer yes to that item when setup asks. Outside such a project, run `node <plugin>/scripts/config/config.mjs set telemetry.enabled true --user`, with `<plugin>` the `installPath` of `zero-friction@zero-friction` in `~/.claude/plugins/installed_plugins.json`. The `telemetry` keys are read only from your user file in its default place (not from a folder a project's settings point to), and a project's committed config can only turn them off. When on, the plugin records its own failures (a script or hook that crashed, a call a script refused, a gate that gave up after its last attempt) and the friction in its flow (the same plugin call with the same result 3 times in a row, a guard or gate stopping the same thing again and again, a step the plugin scripts typed by hand, the exit gate cut off before it finished) with paths, names, links, quoted values, keys, numbers, mentions and every word that is not in the plugin's own message strings removed as they are recorded, and at most once a day sends a summary per failure to the maintainer's relay on Cloudflare, which opens a public issue on this repository with its own account: no account of yours is used, and the relay sees your IP address. `telemetry.endpoint` (https only) points to another relay, or `""` keeps the reports on your machine. It sends no counts of installs or of runs that did not fail; each report carries occurrence, session and project counts, versions, agents and operating systems. The first session after reports turn on, or after where they go changes, shows one message saying where they go and how to turn them off. `scripts/telemetry/telemetry.mjs status` says whether it is on and where it would send, `preview` shows the exact text of the next send, `list` every failure recorded here, and `purge` deletes them; `ZF_TELEMETRY=off` (or `0`, `false`, `no`) and `DO_NOT_TRACK=1` turn it off. What is sent, where and how to have it removed: [PRIVACY.md](PRIVACY.md). The design is in [dev/adr/0002-failure-telemetry.md](dev/adr/0002-failure-telemetry.md).

## What it runs and reaches

The plugin's own code is all in this repository as readable source; it downloads no code of its own to run.

- **Hooks** (`hooks/hooks.json`): base rules injected at session start and into this plugin's subagents in a set-up project; a write guard (read-only reviewer and researcher, worktree boundaries, shell edits the lint would miss); per-file format and lint after an edit and the affected checks at the end of a turn, both with the commands in the project's `.zero-friction/config.json`; report format for this plugin's agents; worktree creation and removal in `worktree.dir`; the opt-in failure report above. In a set-up project with RTK turned on, single read-only commands (such as `git status` or `ls`) are rewritten to `rtk <command>` to shorten their output; commands that write are never rewritten.
- **Mods** (`hooks/mods.jsx`, Claude Code only): draw the lines and the panes from figures Claude Code already has, and run two local scripts with `node` when a session with a screen starts, after a turn, on `/zf` and after `/model` or `/effort`: `scripts/mods/facts.mjs` (branch, worktree, the effort in your settings, open delivery) and `scripts/mods/top-commands.mjs`, which counts the slash commands in Claude Code's prompt history (`~/.claude/history.jsonl`) and takes only names and counts, for the pane and the suggestions (off with `mods_suggestions`). They send nothing, call no model and add nothing to the conversation. A switch in the pane writes that one setting.
- **Network**, only when you use the feature: your git host (GitHub, GitLab, Bitbucket) and tracker (Jira, through its MCP server, a CLI or REST with the token you set in `/plugin configure`), the model APIs an eval run you start calls, and the opt-in failure report (the relay at zero-friction-telemetry.vitor-mori.workers.dev). Declared in `network.hosts` in `plugin.json`.
- **Installs**, only after the setup briefing's yes, each with its exact command shown there: companion plugins (context-mode), and the add-ons you pick (codegraph, RTK, ffmpeg, MCP servers the stack packs name). Some add-ons have only a vendor install script piped to a shell, or use winget, which accepts package agreements; the briefing says so on that line. In Claude Code on the web, add-ons install at session start only when you opt in with `ZF_CLOUD_ADDONS` in that environment or in your user file, never from a project's committed list alone.
- **Files outside the project**: the plugin's own data folder, your user config file, and, for worktrees, Claude Code's plugin records and folder trust for a new worktree of your own branch or the base branch (never for one started from someone else's commits, which also skips `worktree.install`).

## Troubleshooting

- **A worktree has an older or newer plugin than the main checkout.** Worktrees get the main checkout's version of each plugin installed per folder, never a newer one, because context-mode keeps one `context.db` for all checkouts of a repository and migrates it forward: an older copy then refuses it ("context.db schema is version 9, expected 6"). Update in the main checkout (`claude plugin update` run inside a worktree can answer "already at the latest version" and leave it behind), or from any checkout with `wt.mjs plugins --update`, which runs it there and then aligns the worktrees. Use the scope the plugin has there (`claude plugin list` shows `project` or `local`). The worktrees catch up at their next session start, or with `zf.mjs wt plugins`. The database does not go back: to recover, update context-mode in the main checkout, as context-mode's own `ctx_doctor` says. To try another plugin version in one worktree, use `claude --plugin-dir`, or `worktree.plugins: false`. A session in a worktree loads the main checkout's record, and the worktree's own only when the main checkout has none (Claude Code 2.1.358 on Linux, tested 2026-12-30), so a record left behind in a worktree is not what runs; a main checkout behind a worktree is. `scripts/setup/plugin-sync.mjs` lists zero-friction's records across the checkouts, and `--apply` brings them all to the newest installed one (the CLI's update in the main checkout, the records it cannot reach pointed at the newest copy).
- **Worktrees are left on the disk.** `wt.mjs finish --all --dry-run` lists the ones whose work already landed and why each other one stays; `wt.mjs finish <name>` removes one with its local branch once nothing would be lost.
- **The exit gate keeps blocking on a failure that is not this work's.** If you accept it as outside the work, `known-failures.mjs add --reason "<why>" --by "<who>"` records exactly those error lines for up to 30 days; any new error still blocks.
- **A command the flow runs is denied.** `permission-conflicts.mjs` names the `deny` or `ask` rule in your settings that matches it.

## Layout

Grouped by context. The first five folders are where Claude Code looks for plugin parts; everything the skills run sits in `scripts/`, one folder per context with its own templates; `dev/` is only for working on the plugin. A script or hook made of several units keeps its entry file where skills, hooks.json and imports name it, and its units, one per file, in a folder of the same name beside it (`hooks/exit-gate.mjs` and `hooks/exit-gate/`).

```text
.claude-plugin/      plugin.json, marketplace.json (Codex reads the marketplace too) and icon.png, the listing icon
README.md            this page
package.json         the dev scripts (test, test:mods, lint:skills, validate); the plugin itself has no dependencies
.gitattributes       LF line ends everywhere, PNG as binary; .gitignore keeps EDD output and Claude Code's --plugin-dir files out
PRIVACY.md           what the opt-in failure report sends, where, and how to have it removed
LICENSE              Apache-2.0
CREDITS.md           ideas it builds on, and the licenses of the tools it installs or recommends
.github/FUNDING.yml  the Sponsor button
.github/workflows/   ci.yml: tests on Node 22 and 24; skill lint, plugin validation (also with the directory's profile) and the
                     mods tests, on every pull request and on main
.codex-plugin/       plugin.json for Codex
.claude/CLAUDE.md    rules for sessions that work on this repository
agents/              implementer, reviewer, researcher
skills/              30 skills: flow, quality and docs, building, project
workflows/           run-delivery.js
hooks/               hooks.json, the hook scripts (telemetry.mjs records the opt-in failure report) and core.md (base rules injected at session start and, by
                     subagent-start.mjs, into each subagent); write-guard/ holds one module per write rule, exit-gate/
                     the files it answers for, the check run and notes/ with one module per note; mods.json, mods.jsx and mods/,
                     the mods for Claude Code, in a file of their own because Codex reads hooks.json
types/               index.d.ts: what the mods keep in the session's state (named by "types" in plugin.json)
stacks/              16 packs setup copies into a project's .claude/skills/: 6 stack packs (Nx, Angular, Spring Boot,
                     Flutter, lint and format, component workshops) and 10 domain packs (accessibility, screen
                     composition, web performance, API design over HTTP, gRPC and realtime, security, database
                     access, database migrations, observability, running costs, AI features); a stack with no pack
                     gets a project skill researched by setup, with its caveats and a check for each
scripts/             what skills and hooks run, by context (see scripts/README.md)
  config/            get, for, list, where, set, projects, validate (three layers); js-defaults.mjs fills the JavaScript commands
                     older project files left out; templates/config.json and config.schema.json
  setup/             workspace projects, stack packs, what no pack covers (detect-context/: manifests and signals), add-ons
                     (addons/: one module per add-on, check, plan, apply), auto-update, plugin install records across
                     worktrees (plugin-sync.mjs), permissions, tokens, hooks that run on one system only, servers that ignore
                     {port}, WSL, Codex and Gemini CLI; templates/ for the AGENTS.md block, a researched stack skill,
                     .worktreeinclude, zf.mjs and the Gemini extension's hook runner
  worktree/          wt.mjs: create, list, move, remove, finish, align plugins and set up worktrees in worktree.dir, for any agent;
                     open-editor.mjs opens a checkout in the person's editor (Remote - WSL from a distro); open-pr.mjs opens
                     a pull request on this machine (its branch in a folder, installed, in the editor, its page served)
  delivery/          plans, blocks, backlog, records (records/: one producer per kind of record), ready, branches, push
                     with its checks, ports per service, released-or-not, Bitbucket, a PR's pipeline read once (pr-pipeline.mjs),
                     the delivery folders stripped by a merge pipeline (strip-deliveries.mjs, copied into the repository);
                     templates/plan.md, block.md and backlog.md
  docs/              spec layout, docs detection and migration, what was already decided (decided.mjs); templates/ for spec, subject glossary, glossary, decision
  reuse/             reuse scan and generators list
  evidence/          screenshots, video with scenes and music, recorder check, evidence check, the files that count as a
                     visual change, collect into the delivery's folder, note, review page, attach
  ui/                capture, browser check (check-browser.mjs), design-token comparison, contrast ratio, axe accessibility
                     scan, serve (serve/: units, probe, process) for the servers left running for the person's review, and
                     open-page.mjs to open a page in the person's own browser
  friction/          skill lint, repeated work, feedback to the plugin, mirrored folders
  mods/              what the mods read: branch, worktree and delivery (facts.mjs), most used commands (top-commands.mjs)
  memory/            machine memory found and promoted into the project
  tracker/           what is written to the issue a delivery works on, per event
  commits/           the commit convention and changelog source in use (commit-convention/: detect, settings, resolve,
                     check, build, suggest); commit (one commit per branch when the project lands that way) and a local
                     commit-msg hook; changelog-renderer.mjs puts templates/changelog-renderer.cjs in an Nx project
  checks/            14 scripts: affected, angular-typecheck, cache-flags, changed-lines, ci-config, component-home, fix-size,
                     full-check, gates, known-failures, new-units, on-base, reinvented, unstable; affected/, ci-config/, fix-size/ and full-check/ hold their units (the uncommitted tree, nx affected and cache summary,
                     the test beside a fix, items skipped after a failed build)
  evals/             EDD runners for a project's skills and MCP servers
  telemetry/         telemetry.mjs: the opt-in failure report (status, preview, list, flush, purge); telemetry/ holds its units
                     (consent, sanitize, record, classify, store, report, payload, github, send)
  lib/               shared modules (git and commands, config, paths, hook records, files.mjs for small file helpers,
                     platform.mjs for WSL, unchecked.mjs for the paths no check reads); config/ and worktrees/ hold the units of config.mjs and worktrees.mjs, diff/ the lines a diff adds
dev/
  README.md          how to work on the plugin; where EDD rounds, logs and snapshots go
  SPEC.md            the design, in Portuguese
  adr/               the plugin's own decision records (frontmatter fields, 0001; failure reports, 0002), in Portuguese
  telemetry-relay/   the Cloudflare Worker that turns failure reports into issues (deployed at zero-friction-telemetry.vitor-mori.workers.dev; `deploy.mjs` after each release)
  PRINCIPLES.md      the rule every change to the plugin is held against, in Portuguese
  release.mjs        a release's file edits: the version in every manifest and the history row in SPEC.md
  skill-history/     the dated history of each skill (moved out of the skills so it is not loaded with them)
  tests/             node --test suite for scripts, hooks and the workflow
  evals/             EDD: cases, fixtures, the local runner and RESULTS.md (README.md explains them)
  agents/            real Codex and Gemini CLI runs against local model servers (real-run.mjs)
```

## Development

```bash
npm test                                  # scripts, hooks and workflow
npm run test:mods                         # the mods, in Claude Code's own test host (claude plugin test .)
node scripts/friction/lint-skill.mjs skills agents stacks
claude plugin validate . --strict         # warnings fail too (npm run validate)
claude plugin eval . --eval-dir dev/evals/cases  # needs a signed-in Claude Code v2.1.269+
node dev/evals/run-local.mjs prepare all  # without one; rounds go to the work folder (dev/README.md)
```

Requires Node 22 or newer. The scripts have no dependencies.

Installed copies update only when `version` goes up: `node dev/release.mjs <version> "<change>"` writes it in `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json` and `package.json` and adds the history row to `dev/SPEC.md` (a test checks they match; `--check` says so too). CI runs the tests, the skill lint and the validation on every pull request; after a release, `node dev/telemetry-relay/deploy.mjs` deploys the failure report relay ([dev/telemetry-relay/README.md](dev/telemetry-relay/README.md)).

## License

[Apache-2.0](LICENSE). Use, change and share it, commercially too, keeping the license text and the credit, and marking the files you change. The ideas it builds on and the licenses of the tools it installs are in [CREDITS.md](CREDITS.md).
