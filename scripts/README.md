# Scripts

Node 20+ ES modules with no dependencies. Skills call them with `node "${CLAUDE_PLUGIN_ROOT}/scripts/<dir>/<name>.mjs"`. Every script prints a short human summary by default and JSON with `--json`, and exits non-zero only when the caller has to act.

All scripts find the project root by walking up from the current directory to the first folder that holds `.zero-friction/config.json`, falling back to the git root. Settings come in three layers, a higher one winning: `scripts/config/templates/config.json`, the person's user file (`ZF_CONFIG_HOME`, else `%APPDATA%\zero-friction` on Windows, else `$XDG_CONFIG_HOME/zero-friction` or `~/.config/zero-friction`, file `config.json`; keys that describe the project are ignored there) and the project's config. Objects merge key by key; lists and strings replace. The result is normalized (older fields still work: `projectType` becomes one root project, a `fullCheck` string becomes one item, `designSystem.source`/`tokensFile` become one source).

## Config (`scripts/config/`)

| Command | What it does |
|---|---|
| `config.mjs get [<key.path>] [--origin]` | Prints a value resolved over the three layers (objects and lists as JSON). `--origin` adds the layer and file that set it. Skills use this instead of reading the JSON. Exits 1 on an unknown key. |
| `config.mjs list [--origin] [--json]` | Every leaf key with its value, and its layer with `--origin`. |
| `config.mjs where [--json]` | The three files and whether each exists. |
| `config.mjs set <key> <value> --user\|--project`, `unset <key> --user\|--project` | Writes one key into one file; the value is JSON when it parses. `--user` refuses project-only keys. |
| `config.mjs for <file>` | Prints what applies to one file: its project (`name`, `path`, `type`, longest path wins), stack skills, commands (`formatFile` and `lintFile` already matched, `affectedChecks`, `affectedTests`, `fullCheck`) and sizing, with the project's overrides. Globs inside a project are relative to its path; commands run from the repository root. |
| `config.mjs projects` | Prints the projects list. |
| `config.mjs validate [--json]` | Checks the project file and the user file (project-only keys there, an empty project value that hides a user value) against `scripts/config/templates/config.schema.json`, warns on older fields (`projectType`, `workflowMin*`, a string `fullCheck`, `designSystem.source`), project paths that do not exist and `tagRules` tags no project has. Exits 1 on errors. |

`config.mjs for <file>` also returns `skillFiles` (each stack skill's `SKILL.md`, found in `.claude/skills`, `.agents/skills`, a `mirror` folder or a library's `skills/`; the reviewer reads them) and `missingSkills`, the project's `tags`, the `generators` that apply, `createdBy` (the generator that makes this kind of file), `specs` (specs whose `targets` match the file, with their glossary) and `decisions` (the ADR folder). A project gets the `tagRules` of each of its tags; its own fields win.

## Reuse and generators (`scripts/reuse/`)

| Command | What it does |
|---|---|
| `reuse/list-generators.mjs [--for <file>] [--json] [--root dir]` | Lists generators the project has: the config's `generators`, Nx local plugins and `nx.json` defaults, Angular schematics, Plop, turbo gen, mason bricks, JHipster, Gradle `gen*` tasks and package scripts named `gen*`/`new*`/`scaffold*`. `--for` keeps the ones for that file's project. |
| `reuse/reuse-scan.mjs [--base ref] [--files a,b] [--json]` | Finds blocks of `reuse.minLines` meaningful lines in what the change added that repeat code elsewhere in the project. `reuse.scan`: `builtin` (default), `jscpd`, `cpd`, `command` or `off`; an external engine that fails falls back to builtin. |

## Hooks (`hooks/`)

Wired in `hooks/hooks.json`. Each reads the hook JSON on stdin. Codex runs the same file (same event names, `${CLAUDE_PLUGIN_ROOT}` set; `WorktreeCreate` and `WorktreeRemove` are Claude Code's alone). Gemini CLI runs session-start, write-guard, lint-file and exit-gate through the extension `setup/gemini-extension.mjs` builds, as `SessionStart`, `BeforeTool`, `AfterTool` and `AfterAgent`. `lib/hookio.mjs` reads both into Claude Code's shape: a Codex `apply_patch` becomes an Edit (or a Write when it only adds files) with every file of the patch checked, Gemini's `write_file`, `replace` and `run_shell_command` become Write, Edit and Bash, and a denial goes back in Gemini's `decision` form. In those two, session-start also tells the model the plugin's folder, since skills write `${CLAUDE_PLUGIN_ROOT}` and their shell has no such variable.

| Script | Event | What it does |
|---|---|---|
| `session-start.mjs` | SessionStart | Injects `hooks/core.md`, open deliveries (age, stale ones, pending decisions), a "not set up" line when there is no config, a hint when other doc formats are found, and the count of notes about the project that live only in this machine's memory. Stays under 10,000 characters. |
| `cloud-addons.mjs` | SessionStart (startup, resume) | Only in Claude Code on the web (`CLAUDE_CODE_REMOTE=true`): installs and wires `addons.cloud.install` for the session and puts `~/.local/bin` on PATH through `CLAUDE_ENV_FILE`. |
| `rtk-rewrite.mjs` | PreToolUse on Bash | With `addons.rtk.enabled` and mode `plugin-hook` or `auto`, returns `rtk rewrite`'s form of the command as `updatedInput`, with no permission decision, so permission rules still apply. Does nothing elsewhere. |
| `lint-file.mjs` | PostToolUse on Edit, Write, MultiEdit | Runs `commands.formatFile` and `commands.lintFile` for the edited file (glob → command, `{file}` placeholder). Lint failure exits 2 so Claude sees the error. No config, no match: does nothing. |
| `exit-gate.mjs` | Stop, SubagentStop | Lists changed files with git and runs `commands.affectedChecks` (`{files}` placeholder). Failure blocks the stop with the error, up to `maxGateAttempts` per session; then it lets the stop through with a warning. When the checks pass, runs the reuse scan and blocks once per finding with where the code repeats; the same finding never blocks twice. Skips read-only agents and turns with no changes. |
| `write-guard.mjs` | PreToolUse | Denies Edit/Write and writing shell commands for `reviewer` and `researcher`; denies writes outside the worktree when the session runs inside a plugin worktree (`.claude/worktrees/<name>`, or one in `worktree.dir` or prepared with `wt.mjs setup`; a hand-made worktree that only got ports is not held), except in the delivery folders of the repository's checkouts, where block agents record their state; with `protectMainCheckout`, denies `implementer` writes in the main checkout; denies, once per path and session, a Write of a new file that a registered generator creates, naming its command. |
| `worktree-create.mjs` | WorktreeCreate (or `--name <n>` from a workflow agent) | Runs `scripts/lib/worktree-create.mjs`, the code `wt.mjs create` runs for any agent. Creates `<worktree.dir>/<name>` (`.claude/worktrees/<name>` by default; a worktree made inside another one goes next to it) on branch `<worktree.branchPrefix><name>` (the name alone by default), started from the published branch (`origin/<name>` or `origin/<worktree.remotePrefix><name>`, tracked) or else from the remote's default branch after a fetch (`worktree.base: head` keeps the local HEAD; no remote or network: HEAD, said on stderr). Copies `.worktreeinclude` matches, writes `.zf-slot` with a slot number and ports, runs `worktree.install`, installs again, from the worktree, the plugins the main checkout has with project or local scope (Claude Code records those per folder; `worktree.plugins: false` skips it), builds the codegraph index when the project uses one, prints the path as the disk spells it. A new branch with no published one starts from the local base when there is one: the branch set with `worktree-base.mjs`, or the branch of the worktree it is made in. The ref a new branch started from is recorded in git config (`branch.<name>.zfBase` and `zfBaseCommit`, `lib/branch-start.mjs`), so commit, push, the gates and integrate count its own commits from there. Claude Code's trust of the checkout it was made from (or the main checkout) is given to the new folder, only when that one is trusted. A checkout with no `.zero-friction/config.json` (a default branch never set up) takes the config of the branch the worktree starts from (`git show <ref>:.zero-friction/config.json`, user layer as usual), else the new worktree's own file; with neither, stderr says install and ports were skipped. |
| `worktree-remove.mjs` | WorktreeRemove | Removes the worktree when it has no uncommitted changes; deletes its branch only when it has no commits of its own. |
| `report-format.mjs` | SubagentStop | Rejects a zero-friction agent's final report when required sections are missing (see agents). |

## Worktrees (`scripts/worktree/`)

`wt.mjs` is the one entry point for worktrees from any agent or a person; the Claude Code hooks run the same code. Other agents reach it through `.zero-friction/bin/zf.mjs` (written with the `AGENTS.md` block), which finds the installed plugin (`ZF_PLUGIN_ROOT`, `CLAUDE_PLUGIN_ROOT`, then Claude Code's install record, preferring this repository's install and one that has the script, then Codex's copy). Aliases: `wt`, `ports`, `status`, `config`, `base`, `agents` (`setup/other-agents.mjs`), `gemini` (`setup/gemini-extension.mjs`).

| Command | What it does |
|---|---|
| `wt.mjs create <name> [--base <ref>] [--json]` | `--base` starts it from a branch or commit named on purpose. Otherwise as the WorktreeCreate hook: `<worktree.dir>/<name>` on branch `<worktree.branchPrefix><name>`, ignored files, slot and ports, install, per-folder plugins, code graph, the recorded start, Claude Code's trust carried from the checkout, and the config of the start branch when the checkout has none. Prints only the path. A folder inside the repository is added to `.git/info/exclude`. |
| `wt.mjs path <name>` | The folder of a worktree, by folder name or branch. |
| `wt.mjs list [--json]` | Every worktree: branch, slot, who made it (plugin, adopted, external tool), locked, outside the folder. |
| `wt.mjs remove <name\|path> [--force]` | Removes a worktree with no uncommitted changes and its branch when every commit on it is on another branch or a remote; stops the worktree's codegraph daemon first (`.codegraph/daemon.pid`, only when the process is codegraph's) and drops the folder's plugin install records after; refuses a locked one and another tool's (`--force` for those made by Codex or Gemini CLI). |
| `wt.mjs move <name\|path> [--to <folder>]` | `git worktree move` into `worktree.dir` (or `--to`), then repeats the per-folder plugin installs at the main checkout's versions, drops the old folder's install records, moves Claude Code's trust of the folder (only when the old one was trusted) and rebuilds the code graph there; a hand-made worktree gets ports. Refuses a locked worktree and one with submodules (git cannot move those), and from inside the worktree itself. |
| `wt.mjs plugins [--json]` | Gives every worktree the main checkout's version of each plugin it has with project or local scope (copies the main record; `claude plugin update` inside a worktree can answer "already at the latest version" and leave it behind) and drops the records of worktrees that are gone from the worktree folders. Session start does the same in every set-up project; `worktree.plugins: false` turns both off. |
| `wt.mjs setup [path] [--tool <name>]` | Prepares a worktree another tool made (Codex app, `gemini --worktree`): ignored files, a slot it keeps, install, plugins, code graph. Marked `external`, so the plugin never sweeps or removes it without `--force`. |
| `lib/branch-start.mjs` | Where a branch's own work starts: the ref and commit recorded in git config when the plugin creates the branch, resolved to the merge-base with that ref, or to the recorded commit when the ref was rewritten (amended) or is gone; `ownBase` falls back to the merge-base with `gitHost.baseBranch`. Used by commit, push, the gates, the reuse scan, changed-lines and integrate. |
| `delivery/records.mjs [--base <ref>] [--json]` | The records a change owes and whether the diff has them, per project it touches: the subject spec's History (`paths.specs`, by the spec's `targets` or a subject folder named after the project), the spec formats the project already keeps (OpenSpec, Spec Kit, mattpocock, its own folders, found by `detect-docs.mjs`: files that name the project), the changelog by its source (commit lines, a change file, or a buffer), the migration buffer (`CHANGES.md` or an Unreleased section) when a library's entry, manifest or build changed, its usage skills, the release summary (at release), a decision record when the change swaps an executor, builder or dependency or edits a workspace-wide file (found in `paths.decisions` by those names, or added), and stack skills that name a changed file. Each item is `missing`, `check`, `present` or `later`. Read-only; used by the reviewer, the pre-PR checks and the small path. |
| `checks/known-failures.mjs add --reason <why> [--by <who>] [--days 14] [--check <command>] \| list \| remove <id>\|--expired` | A failure the person accepted as outside the delivery. `add` records the normalized error lines of the last exit-gate failure in this checkout (or of `--check`, run now), with the reason, who decided, the date and an end date (14 days by default, 30 at most), in `<git-common-dir>/zero-friction/known-failures.json`: shared by the repository's worktrees on this machine, never committed. The exit gate lets a failing check through only when every error line it prints is in a live record for that same command, says so once per session, and blocks any other line; an expired record blocks again and asks to renew or fix. |
| `lib/sibling-work.mjs` | Other worktrees (the main checkout included) whose branch started from the same base as this one, starts from this branch, or is that base, with what each changed since its own start and what it shares with this checkout. Read by `status.mjs` and the session start, so two deliveries from DEV-1006 see a shared `nx.json` before both edit it. |
| `lib/claude-trust.mjs` | Carries Claude Code's folder trust (`projects[<folder>].hasTrustDialogAccepted` in `~/.claude.json`): moved with `wt.mjs move`, copied to a new worktree from the checkout it was made from. Never made from nothing. |

`worktree.dir` is relative to the main checkout (absolute or `~/` also work); `{repo}` is the main checkout's folder name. It is the one `worktree` key a person's user file may set. Session start sweeps clean plugin worktrees there and in `.claude/worktrees`, never elsewhere.

## Deliveries (`scripts/delivery/`)

Templates for the plan and each block are in `scripts/delivery/templates/`.

| Command | What it does |
|---|---|
| `init-delivery.mjs <id> "<title>" [--specs a,b] [--blocks x,y] [--reason "why"]` | Creates, in the checkout the session works in (a linked worktree keeps its own), `.zero-friction/deliveries/<id>/plan.md` (from `templates/plan.md`, with the `Reason:` line that becomes the History reason) and one `<block>.md` per block (from `templates/block.md`). Prints the folder path, relative to that checkout. Refuses an id whose plan already exists here or in another checkout (`lib/config.mjs` `deliveryDir`: this checkout, then the main one, then the other worktrees). |
| `status.mjs [--json] [--siblings --json]` | Lists open deliveries, this checkout's first and then the other checkouts' (`where`: `here`, `main checkout` or the worktree's folder; `dir`: the absolute delivery folder, which `run-delivery` takes as `deliveryDir`): title, age in days, stale flag, items done/total, block statuses, pending decisions. Before them, the other checkouts working on the same base (`lib/sibling-work.mjs`) with the files each changed, staged ones included, and which of those this checkout changed too; `--siblings --json` prints only that. |
| `merge-block-states.mjs <id>` | Writes the "State" section of `plan.md` from the block files (summary, pending decisions, next step). |
| `close-plan.mjs <id> [--force] [--dry-run]` | Refuses while items are open or decisions are pending (unless `--force`); prints the history lines to add to the specs (JSON with `--json`) and deletes the delivery folder (`git rm` when tracked) in the checkout that holds the plan. `--dry-run` prints the rows and deletes nothing. |
| `close-plan.mjs --check` | Exits 1 when any delivery folder is still committed or staged. Run before opening a PR. |
| `bitbucket.mjs repo\|pr-find\|pr-create\|pr-get\|comments\|comment\|pipelines\|steps\|log\|rerun\|merge` | Bitbucket Cloud over REST 2.0 with the git host token and account email: open or find the delivery's PR, read comments (inline ones with file and line), comment, read pipelines and step logs, rerun, merge. Workspace and repository from the `origin` remote. Writing commands only after the person's yes. |
| `assemble-delivery.mjs <id> --branches a,b [--base <branch>]` | `--base` defaults to the start recorded for `delivery/<id>`, then the local base (`worktree-base.mjs set`, or the branch of the worktree it runs in), then `gitHost.baseBranch`. Creates or updates branch `delivery/<id>` in its own worktree (`<worktree.dir>/delivery-<id>`, or wherever that branch is already checked out) and merges each block branch; the main checkout is not switched. Stops at the first conflict and lists its files. `--prepare` only creates the branch and worktree and makes `delivery/<id>` the local base, so the blocks' worktrees start from it. |
| `worktree-base.mjs set <branch> \| clear \| show [--json]` | The local base new worktrees start from (a delivery branch, a branch not yet on the default branch), kept for 24 hours and only while the branch exists; `close-plan.mjs` clears a delivery's. `show` also prints where the current branch started and where its own commits count from. |
| `worktree-base.mjs record <ref> [--branch <name>] \| of [<branch>] [--json]` | `record` writes the start of a branch made by hand or before records (its merge-base with `<ref>`). `of` prints the branch a delivery is built on and integrates into: its recorded start, the local base, else `gitHost.baseBranch` (the `baseBranch` given to run-delivery). |
| `integrate.mjs <branch> [--base <branch>] [--message "..."] [--confirm]` | Branch-only mode: takes the delivery's own work (the commits after its recorded start) as one change onto the base, removes its worktree and deletes the branch. The base defaults like `worktree-base.mjs of`; `--base` wins. With `commits.landing: single` and a base that is a branch of its own (not `gitHost.baseBranch`) with its commit, the change is folded into that one commit (amend, message kept unless `--message`); otherwise one new commit. The base changes where it is checked out (its own worktree included). Never pushes. Without `--confirm` it only prints what it would do. |
| `ports.mjs [--json]` | Prints the slot of the current worktree (slot 0 in the main checkout), its port per service in `worktree.ports` (default Storybook, app, e2e), recomputed from the current config, and `urls`: Storybook and each playground with `{port}` / `{port:<service>}` filled in. |
| `push.mjs [--force] [--dry-run] [--json]` | Pushes the current branch under its remote name (`worktree.branchPrefix` off, `worktree.remotePrefix` on) after the checks a branch must pass: not the base branch, no other local branch with that name, no delivery plan in git, one commit when `commits.landing` is `single`, no changed file under `paths.frozen`, every `mirror` in sync. Runs `gitHost.push` when set (`{branch}`, `{remoteBranch}`, `{force}`), else `git push`, with `--force-with-lease` and the expected remote commit when forced. Exit 1 refused, 3 the push failed (exit 3 with `remoteChanged` when someone else pushed). |
| `published.mjs <path...> [--symbol <name>] [--project <name>] [--tag <tag>] [--json]` | Whether a file, or a name in it, was in the last release tag (`changelog.tagPattern`, `{project}` a project's name). Something added since the tag reached nobody yet. Exit 3 when there is no release tag. |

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

### Backlog (`scripts/delivery/backlog.mjs`)

| Command | What it does |
|---|---|
| `backlog.mjs add <id> "<title>" [--issue K] [--specs a,b] [--reason r] [--origin o] [--from <file or open delivery>] [--park]` | Writes `paths.backlog/<id>.md` (default `docs/backlog`): issue key or `-`, specs, reason, origin, items, decisions, open questions. `--from` copies an older plan as written and leaves the original; `--park` also removes an open delivery folder. |
| `backlog.mjs list [--json]` | The items, with issue, specs, open items and questions. `status.mjs` and the session start count them as planned work, never as stale. |
| `backlog.mjs link <id> <KEY>` | Sets the issue key. |
| `backlog.mjs start <id> [--blocks a,b]` | Opens the delivery (named by the issue key when there is one) with a `Backlog:` line; `close-plan.mjs` deletes the item in the same PR. |
| `backlog.mjs drop <id>` | Removes an item (staged when tracked). |

## Setup (`scripts/setup/`)

| Command | What it does |
|---|---|
| `workspace-projects.mjs [--from auto\|nx\|workspaces\|gradle\|maven] [--write] [--json]` | Reads the projects from Nx (with tags), package.json or pnpm workspaces, Gradle `settings` includes or Maven modules, in the shape of `config.projects`; `--write` merges like `nx-projects.mjs`. |
| `nx-projects.mjs [--write] [--json] [--nx "<cmd>"]` | Reads `nx show projects` and each project's root and type into the shape of `config.projects`. With `--write`, merges into the config: new projects added, existing ones keep their own fields, projects Nx no longer has are kept and reported. |
| `enable-autoupdate.mjs [--repo owner/name \| --path dir] [--marketplace name]` | Sets `autoUpdate: true` on the zero-friction marketplace in `.claude/settings.json`, declares the context-mode marketplace and enables both plugins. Keeps every other setting, and leaves a plugin the person disabled as disabled. |
| `detect-stacks.mjs [--json] [--root <dir>] [--not-installed] [--kind stack\|domain]` | Read-only. Matches the project against every `stacks/*/stack.json` (files, package dependencies, file contents) and lists the packs that apply with the signal that matched. Each entry has `kind` (`stack` for a technology, `domain` for a concern such as accessibility or migrations), `suggest` (when to recommend a domain pack) and `installed` (the project already has `.claude/skills/<skill>/SKILL.md`). `--not-installed` keeps only the packs still to offer; `researching` uses it for unasked suggestions. Skips dependencies, build output and worktrees. |
| `install-stack-skills.mjs [--skills a,b] [--fill f.json] [--drafts dir] [--force] [--dry-run]` | The only way setup writes `.claude/skills/` (Claude Code asks approval for its own Write/Edit there, so headless runs would fail). Copies the chosen packs (without `stack.json`), fills each one's "## This project" section from `--fill` (`{"<skill>": "<markdown>"}`), installs the from-scratch skills in `--drafts` (one folder each, with a `SKILL.md`) and removes that folder once all are in. Each skill is written beside its target and swapped in, so no empty folder is left; an empty folder counts as not installed. Keeps a skill the project already has unless `--force`, and prints the suggested `stackSkills` map from each pack's default globs. Each pack skill gets `.zero-friction-pack.json` (pack and hash of its text). `--update [--skills a,b]` refreshes the pack skills whose pack changed: the pack's files are replaced, the project's "This project" section and the files it added stay. Exits 1 on an unknown pack or bad input, 3 while a `<!-- setup:` placeholder is left. |
| `addons.mjs check\|plan\|apply\|cloud-script [--only rtk,codegraph,ffmpeg,mcp,plugins] [--json]` | Finds the companion plugins (context-mode, installed with project scope when missing; `addons.plugins.skip` leaves one out), rtk, codegraph, ffmpeg (when the project records evidence videos; installed with winget, Scoop, Chocolatey, Homebrew or the Linux package manager, never waiting for a sudo password; stale `evidence.ffmpeg`/`ZF_FFMPEG` paths reported), Atlassian MCP servers still on the v1 endpoint (moved to v2 in the same scope) and the packs' MCP servers on this machine and in this project, plans only what is missing (install per OS from each tool's own installer, wiring for this project, codegraph's prompt hook removed and telemetry off unless the config keeps them), runs the plan after the briefing's yes, and prints a cloud environment setup script. |
| `check-stack-skills.mjs [--json]` | Read-only. Checks that every name in `stackSkills` has a `.claude/skills/<name>/SKILL.md` with no placeholder left, and lists empty skill folders. Prints the exact command that fixes each pending skill. Also lists pack skills older than the plugin's pack (`outdated`, not a failure) with the `--update` command. Exits 1 when something is pending, 2 without a config. |
| `token-guide.mjs [--json] [--git-host k --git-connection c] [--tracker k --tracker-connection c]` | Read-only. Says, for the config's git host and tracker (or the flags, before setup), whether the plugin's options need a token: only a REST connection does; a logged-in CLI or an MCP server leaves them empty. For a needed token: which kind, where to create it, the minimum permissions, and whether it is set (never its value). GitHub as host and tracker shares one token; Bitbucket and Jira also need `api_user`. Exits 1 when a needed value is not set, 2 without a config or flags. |

| Command | What it does |
|---|---|
| `other-agents.mjs check [--json]` | Read-only. Whether Codex and Gemini CLI are on PATH, Codex has the plugin, the Gemini extension is built, Gemini reads `AGENTS.md` here (`.gemini/settings.json` `context.fileName`), and how the skills reach `.agents/skills`. |
| `other-agents.mjs setup --agents codex,gemini [--link] [--dry-run] [--json]` | Mirrors `.claude/skills` into `.agents/skills` (a `mirror` entry, synced now and by `install-stack-skills.mjs`; a project whose own skills live in `.agents/skills` keeps that folder as the source), adds `AGENTS.md` to Gemini's `context.fileName` next to `GEMINI.md`, and prints each machine's one-time step. `--link` builds and links the Gemini extension here. |
| `gemini-extension.mjs build [--dir <folder>] [--link] [--json]` | Builds the Gemini CLI extension in `~/.zero-friction/gemini/zero-friction` (Gemini reads extension hooks from `hooks/hooks.json`, Claude Code's path, so the extension cannot be the plugin folder): manifest, hooks in Gemini's events, `run-hook.mjs` (finds the plugin each run: its last folder, `ZF_PLUGIN_ROOT`, Claude Code's or Codex's install; does nothing when none) and a copy of the skills, refreshed at session start when the plugin's version changes. `--link` runs `gemini extensions link --consent`. |

`setup/agents-block.mjs [--reference <folder>] [--dry-run]` writes the `AGENTS.md` block from `templates/agents-block.md` with the config's folders and a "Commands in this project" part built from what the project has (the config's checks and lint commands, Nx, package scripts, generators, codegraph and RTK when on), in place between its markers, and adds an `@AGENTS.md` import to `CLAUDE.md` or `.claude/CLAUDE.md` when one exists. Templates used by setup live in `scripts/setup/templates/` (`agents-block.md`, `worktreeinclude`) and `scripts/config/templates/` (`config.json`, `config.schema.json`).

## Docs (`scripts/docs/`)

Templates for specs, subject glossaries, the glossary index and decisions are in `scripts/docs/templates/`.

| Command | What it does |
|---|---|
| `detect-docs.mjs [--json]` | Detects OpenSpec, mattpocock, Spec Kit and custom doc folders and counts what each holds. On a set-up project, `counts.flatSpecs` lists specs still in the flat layout. |
| `spec-layout.mjs retire <area>/<subject> --reason "<why>" [--replaced-by <area>/<subject>]` | Moves a subject's folder to `<area>/_retired/<subject>/` with a History row, refreshes the glossary index and prints the specs that still link to it. Searches, the index and checks skip `_retired/`. |
| `spec-layout.mjs plan \| migrate \| index` | Spec layout is `<paths.specs>/<area>/<subject>/spec.md` plus `glossary.md` when the subject has its own terms. `plan` lists flat specs and their new place; `migrate` moves them, turns each "Terms" section into `glossary.md` (or drops it when empty), rewrites links in `docs/` and `AGENTS.md`, and rebuilds the index; `index` rebuilds the index table of `paths.glossary` (term → subject glossaries) and a "Same word, different meaning" table for words several subjects define. |
| `migrate-docs.mjs --plan [--format f]` | Writes a proposed mapping to `.zero-friction/migration.json` and prints it. Nothing else is written. |
| `migrate-docs.mjs --apply [--mapping file]` | Executes an approved mapping. Each entry is `{source, target, kind}` with kind `spec`, `history`, `plan`, `decision`, `glossary`, `delete` or `keep`. |

## Friction: skills, repeated work and feedback (`scripts/friction/`)

| Command | What it does |
|---|---|
| `lint-skill.mjs <path...> [--json]` | Checks SKILL.md and agent files: under 500 lines, frontmatter with name and description, a name in lowercase letters, digits and hyphens (a gerund is suggested with a warning, not required), "Not for" in the description, no broken relative link (any file, in SKILL.md and its references), one-level reference links, a table of contents in references over 100 lines, no all-caps ALWAYS/NEVER/MUST. |
| `mirror.mjs check\|sync [--json]` | Keeps each `mirror` entry (`{ from, to }`) an exact copy of its source: `check` exits 1 and lists what differs, `sync` copies what is missing or changed and deletes what the source no longer has. |
| `find-repeated-work.mjs [--dir <sessions>] [--json]` | Reads Claude Code session logs (`~/.claude/projects/<project>/*.jsonl` by default) and lists repeated shell commands and repeated questions. |
| `send-feedback.mjs record --pattern --piece --where --scope local\|generalizable` | Appends an item (FF-n) to `.zero-friction/friction-feedback.md`. |
| `send-feedback.mjs pending [--json]` | Lists generalizable items not sent yet. |
| `send-feedback.mjs send --items --title --body-file [--repo]` | Opens one issue in the plugin repository with the approved text through `gh` and marks the items (exit 0). Without a signed-in `gh`, prints the GitHub MCP fields and a prefilled link (exit 3) and marks nothing. |
| `send-feedback.mjs mark --items (--url \| --link)` | Marks items sent through the MCP, or handed over as a link. |

## Memory (`scripts/memory/`)

| Command | What it does |
|---|---|
| `machine-memory.mjs list [--entries] [--since-review] [--json]` | Read-only. Notes agents saved about this project outside it: Claude Code auto memory (`~/.claude/projects/<repo>/memory`, or `autoMemoryDirectory`), `CLAUDE.local.md`, subagent memory with local or user scope, and global files of other agents (`~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md`, Codex memories). Each note has an id. |
| `machine-memory.mjs promote --plan <json> [--apply] [--remove]` | Moves the approved notes into a stack skill's "This project" section (`.claude/skills/` and `.agents/skills/` when that copy exists) or the notes block of `AGENTS.md`; `--remove` then deletes the promoted and dropped notes from the machine files, with a backup. Dry run without `--apply`. |
| `machine-memory.mjs reviewed` | Records the review date in the user config folder; SessionStart then points only to newer notes. |

## Tracker (`scripts/tracker/`)

| Command | What it does |
|---|---|
| `issue-updates.mjs policy [--event e] [--id <delivery>] [--json]` | Read-only. The mode (`off`, `ask`, `auto`) and the actions per event (`start`, `planned`, `implemented`, `prOpened`, `merged`) from `issueUpdates`, each marked done when recorded for the delivery. `auto` counts only from the project file; from the user file or the template it reads as `ask`, with a note. No tracker: `off`. |
| `issue-updates.mjs comment --event e --key KEY [--id <delivery>] [--block b] [--summary s] [--pr url]` | Read-only. The comment text: `issueUpdates.commentTemplate` filled with `{{key}} {{event}} {{title}} {{summary}} {{items}} {{specs}} {{pr}} {{branch}} {{block}}`, or a short built-in one in `languages.specs`. Items and specs come from the plan. |
| `issue-updates.mjs record --id <delivery> --event e --action a [--block b]` | Records an action done on the issue in the delivery folder, so it is not repeated. |
| `issue-updates.mjs key "<url or text>"` | The issue key in a Jira, GitHub, Linear link or text, by `tracker.issuePattern` first. |

## Commits (`scripts/commits/`)

| Command | What it does |
|---|---|
| `commit-convention.mjs detect [--json]` | Read-only. The commit convention in effect (`conventional` or `none`, and why), the tools found by their files and their role (commitizen npm or Python, commitlint and its presets, Nx Release, changesets, release-please, semantic-release, git-cliff, commit-and-tag-version, release-it), commit-msg hooks and PR-title checks, the changelog source (`commits`, `files`, `buffer`, `none`), how many of the last 50 commits follow Conventional Commits, the allowed scopes and, when something is missing, suggestions with their cost. The config's `commits` and `changelog` win over detection. |
| `commit-convention.mjs check "<message>" \| --file <path> [--json]` | Exits 1 with each problem: type, scope, header length, blank line, breaking-change marking (`commits.breaking`), change lines (`commits.changeLines`), forbidden footers. Custom types in nx.json `release.conventionalCommits.types` count as allowed. With convention `none`, only length and layout. |
| `commit-convention.mjs message --type t --subject s [--scope] [--body] [--breaking] [--issue] [--changes "type:text;..."]` | Prints the message in the convention, with the issue key where `commits.issueKey` says, and checks it. |
| `commit-convention.mjs scopes` | The scopes a message may use: `scopeList`, plus library or all project names with `projectScopes`. |
| `commit.mjs --file <message> [--amend auto\|yes\|no] [--dry-run]` | Checks the message, then commits: the project's `commits.command` when set, else `git commit -F`; with `commits.landing: single` the branch's one commit is amended. Commits count from the branch's recorded start (`lib/branch-start.mjs`), else from the merge-base with `gitHost.baseBranch`. `commit.mjs count` (exit 1 when `single` and more than one commit) and `commit.mjs squash --file <message>` (joins the branch's commits into one). Never `--no-verify`. |
| `git-hook.mjs status\|install\|remove [--json]` | A local commit-msg hook (in the repository's `.git/hooks`) that runs `commit-convention.mjs check`. Writes nothing where the project manages hooks (`core.hooksPath`, husky, lefthook, pre-commit, its own hook); `status` says what line to add there. Without the plugin the hook lets the commit through. |
| `changelog-renderer.mjs status \| install [--path p] [--wire] [--force]` | The Nx Release renderer that turns each change line of a commit body into a changelog entry under its type's title. `install` copies it into the project (default `tools/release/changelog-renderer.cjs`) and prints the nx.json lines; `--wire` writes them, never over another renderer without `--force`. `status` shows which renderer each changelog uses. |

## Checks (`scripts/checks/`)

| Command | What it does |
|---|---|
| `changed-lines.mjs [--base <ref>] [--json]` | Runs `commands.changedLines` (`{ name, run, files? }`, `{files}` placeholder) and keeps only the findings (`path:line`, or the stylish layout) on lines the work added or changed, whitespace-only changes left out: a ratchet for rules the old code does not follow yet. The Stop hook runs it after `affectedChecks` pass. Exit 1 findings, 2 a check failed without findings. |

## Evals (`scripts/evals/`)

| Command | What it does |
|---|---|
| `skill-evals.mjs init <name>` | Cases for a project skill from its Examples and "Not for" list, plus a held-out case, in `evals/skills/<name>/cases/`. |
| `skill-evals.mjs run <name> --model <id> [--runs 3] [--baseline none\|<ref>]` | Each case through `claude -p` in a fresh worktree with project settings only, with the skill and against no skill or an older version; free graders, `llm` graders with `--judge-model`. Trigger and near-miss rates per arm. |
| `mcp-eval.mjs run <suite> --provider anthropic\|gemini\|openai --model <id> [--runs 5]` | MCP tasks through a plain API loop, one server process per run, scripted turns, graded by the project's checker; stops when the checker fails its controls. |
| `mcp-eval.mjs controls <suite>`, `replay <suite> [--round r]` | The checker against known good and bad results; the recorded tool calls against the current server, with no model. |
| `skill-evals.mjs compare`, `mcp-eval.mjs compare` | Per case median, range, pass^k and tokens; a paired bootstrap over cases and the verdict (better, not-worse, worse, inconclusive) against the margin, with warnings for moving model names, dirty trees and few runs. |

Rounds go to `<ZF_WORK_DIR or temp>/zero-friction/evals/<project>/`, never into the repository.

## Evidence (`scripts/evidence/`) and UI (`scripts/ui/`)

| Command | What it does |
|---|---|
| `ui/capture.mjs (--story <id> \| --url <url>) [--width 1280] [--id <delivery>] [--out file.png]` | Opens the page with Playwright, takes a screenshot, collects console errors, prints the direct link. Exits 3 when Playwright is not installed. |
| `ui/check-browser.mjs [--json]` | Checks that Playwright loads and a Chromium starts, without opening a page or writing a file. Exit 3 without Playwright, 5 when no browser starts. |
| `evidence/collect.mjs <id> <file...> [--note "..."]` | Copies screenshots or videos into the delivery's `evidence/` folder (deleted with the plan) or, when `paths.evidence` is set, into `<paths.evidence>/<id>/`, and updates its `index.md`. `--json` reports `kept`: true when the evidence outlives the delivery. |
| `evidence/visual-changes.mjs [--base <ref>]` | Lists changed files that match `evidence.visualChangeGlobs`. Exit 0 when there is a visual change, 1 when there is none. |
| `evidence/shoot.mjs --id <id> --label before\|after (--story <id> [--base <url>] \| --url <url> [--name <n>])` | One screenshot per `evidence.viewports` × `evidence.themes`, cropped to the content, animations frozen, `mask` painted over; collected into the delivery's evidence. Exit 3 without Playwright or a browser. |
| `evidence/compose.mjs --id <id>` | With `evidence.beforeAfter: side-by-side`, puts each before/after pair in one labelled image (labels in `languages.specs`). |
| `evidence/check-recorder.mjs [--json]` | Checks that this machine can record evidence videos: Playwright in the project and how it records (its screencast from 1.59, else recordVideo with Playwright's own ffmpeg build in its browsers cache, `PLAYWRIGHT_BROWSERS_PATH` or the OS cache folder), ffmpeg (joining scenes, mp4, gif, sound; when missing it prints `addons.mjs apply --only ffmpeg`; a configured path that no longer exists is a warning and the next ffmpeg is used). Exit 1 when nothing can record (prints `npx playwright install ffmpeg`), 3 without Playwright, 4 when video is off. |
| `evidence/record.mjs --id <id> (--script <script.json> \| --steps <steps.json> (--story <id> \| --url <url>)) [--base <url>] [--name <n>]` | Records one video per delivery: a scene per story or page, each step (click, fill, press, hover, check, select, waitFor, wait) with its target ringed and the rest dimmed. Scenes are joined at `video.width` × `video.height` with ffmpeg, which lays the captions (a band at the bottom) and the cards (full frame) over the video at fixed places, each up for its reading time, and adds optional music (`synth` or a file). No narration. Saves a contact sheet (one frame per step) and the script next to the video. Without ffmpeg the texts are drawn on the page; without a recorder, numbered frames in one image. Exit 2 bad script, 3 without Playwright or a browser, 4 when video is off. |
| `evidence/audio.mjs check` | Whether ffmpeg is there (`ZF_FFMPEG`/`FFMPEG_PATH`, `evidence.ffmpeg`, the project's `ffmpeg-static`, PATH, then the folders winget, Scoop and Homebrew link into; a stale configured path is reported with the file to fix; ffprobe is not needed) and the music the config asks for can be used. |
| `evidence/note.mjs --id <id> [--summary "..."]` | Writes `note.md` from `evidence.noteTemplate` and the index, and `review.html` (every image and video on one page); prints `attachTo` (tracker, pr) and `kept`. |
| `evidence/attach.mjs --id <id> [--key <KEY>] [--pr <n\|url>] [--to tracker\|pr\|both] [--prepend <file>] [--dry-run] [--again]` | Sends the note and the files in one comment: GitHub issue or PR with `gh ... comment --attach` (gh 2.99+, images and videos), Jira over REST (tracker token, account email, `tracker.url`); anything else, or without those, `manual` with the reason. Videos over `evidence.maxUploadMB` are shrunk first. Records `merged`/`evidence` so a rerun does not post twice. `--dry-run` sends nothing. Exit 1 when a target failed. |
| `lib/evidence.mjs` | Evidence settings with defaults (`evidenceSettings`), shot names and pairing, the note text. |
| `lib/video-script.mjs` | The video script (scenes, steps, labels), reading time of a text, the ring drawn on the page, the caption and card images, the texts' timeline, and the ffmpeg arguments (join and lay texts, mix music, convert, shrink, generated track). |
| `lib/plugin-options.mjs` | The plugin's options (`git_host_token`, `tracker_token`, `api_user`). Claude Code gives them only to hooks; `exportOptions` (run by the SessionStart hook) writes the ones set into `CLAUDE_ENV_FILE` as `ZF_GIT_HOST_TOKEN`, `ZF_TRACKER_TOKEN` and `ZF_API_USER`, so scripts and CLIs run through Bash can read them. A value with a quote or line break is skipped. Nothing prints a value. |
| `ui/compare-tokens.mjs [--tokens file] [--json]` | Compares the DS tokens with the CSS custom properties in `designSystem.styleGlobs` and finds raw colors. Divergences already listed in a spec's "DS divergences" table are skipped. Exits 1 on new findings. |
| `ui/contrast.mjs <fg> <bg> [--size normal\|large\|ui] [--level AA\|AAA] [--json]` or `--pairs file.json [--css a.css,b.css]` | WCAG 2.2 contrast ratio. Takes hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, basic named colors and `var(--x)` resolved from the `--css` files; a transparent foreground is blended over the background. Pairs file: `[{"fg","bg","size"?,"name"?}]`. Exits 0 when every pair passes, 1 on a failure, 2 on input it cannot read. |
| `ui/a11y-scan.mjs (--story <id> \| --url <url>) [--tags wcag2a,...] [--include <selector>] [--width 1280] [--json]` | Runs axe-core (from `axe-core` or `@axe-core/playwright` in the project) on the page through the project's Playwright, WCAG 2.0 to 2.2 A and AA rules by default, and lists violations by impact with the failing selectors. Automated rules find only part of the problems. Exits 0 with none, 1 with violations, 2 on bad usage, 3 when axe-core, Playwright or a browser is missing. |
