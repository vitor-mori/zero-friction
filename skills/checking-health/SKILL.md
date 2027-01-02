---
name: checking-health
description: Checks that a project's zero-friction setup still works (config commands, add-ons, permissions, connections, stale deliveries) and proposes fixes. Use for "check health", "is the setup ok", odd hooks or an exit gate failing on a command. Not for setting up (setting-up-projects).
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-stacks.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-context.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/detect-docs.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" list*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" check*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/wsl-check.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/server-ports.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" validate*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/agents-block.mjs" --dry-run*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/agents-block.mjs" --check*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/ci-config.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs" --json)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/hook-portability.mjs")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/hook-portability.mjs" --json)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/permission-conflicts.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/unstable.mjs")
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/unstable.mjs" --json)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/cache-flags.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/angular-typecheck.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/telemetry/telemetry.mjs" status*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" list*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/check-browser.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" detect*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/tracker/issue-updates.mjs" policy*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/git-hook.mjs" status*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/mirror.mjs" check*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/strip-deliveries.mjs" --installed*)
---

# Checking health

The hooks and scripts trust `.zero-friction/config.json`. When a command in it no longer exists or a tool was removed, every turn pays for it: the exit gate blocks, lint runs the wrong tool, or the codegraph answers from an old index. This skill finds those breaks cheaply and proposes the fix.

It also runs after a stack or tool change and at the end of setting-up-projects. Not for new skills or hooks (improving-friction) or a delivery's pre-PR checks (delivering).

Run every check, collect the results, then report once. Each result names the command that proved it and its exit code, so the person can rerun it.

## Checks

### 1. Config

- `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" validate` exits 0. It checks the file against `scripts/config/templates/config.schema.json` (an error is a finding) and warns on older forms, which still work and are not findings on their own: `projectType` (read as one root project), `workflowMinBlocks` (read as `orchestration.minIndependentBlocks`), a string `commands.fullCheck` (one item named `full`), and `designSystem.source` with `tokensFile` (one source with role `design-reference`). A project `path` that does not exist and a `tagRules` tag no project has are findings. A key the template has and the project lacks means the plugin was updated after setup; the template value applies until it is filled.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/agents-block.mjs" --check` exits 1 with one line when the `AGENTS.md` block (its folders, its "Commands in this project") or the `.zero-friction/bin/zf.mjs` shim no longer matches the config; that is a finding, and the fix is the same command without `--check`, which also adds the `AGENTS.md` import a `CLAUDE.md` or `.claude/CLAUDE.md` lacks.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs"` lists what the workspace has (Nx, package.json or pnpm workspaces, Gradle, Maven); a project missing from either side is a finding, and the fix is `workspace-projects.mjs --write`.
- Every `generators` entry still runs: its command with the generator's dry-run flag exits 0 (skip entries without one and say so).
- Every skill named in `stackSkills`, top level and per project, has a folder under `.claude/skills/`, and `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/lint-skill.mjs" .claude/skills/*` passes.

### 2. Commands

Commands can differ per project. For each project, pick one tracked file inside it, read its commands with `config.mjs for <file>`, and for each command pick one tracked file that matches its glob (`git ls-files '<glob>' | head -1`) and run it from the repository root:

| Key | How to run it | Healthy when |
|---|---|---|
| `lintFile` | with `{file}` replaced | exit 0, or lint findings (the tool ran); not "command not found" |
| `formatFile` | on a file with no local changes | the file is unchanged afterwards (`git diff --quiet -- <file>`); if it changed, restore it with `git checkout -- <file>` and report that the repo is not formatted with this command |
| `affectedChecks` | with `{files}` = that one file | exit 0 |
| `affectedTests` | with `{files}` = one source file that has tests | exit 0 and at least one test ran |
| `worktree.install` | do not run; check the binary resolves (`command -v <first word>`) | found |
| worktrees (`git worktree list`) | each linked worktree has `.zf-slot`; session start reserves a slot for one made outside the plugin (marked `adopted`, never removed automatically); report any still missing; `wt.mjs finish --all --dry-run` names worktrees whose work already landed (remove them) | every worktree has its own ports |
| `fullCheck` | do not run any item; it is the slow suite. Check that each item's binary resolves | each item found, reported by its `name` |
| servers (`ui.playgrounds[].start`, `ui.storybookStart`, `ui.services`), only with `ui.storybookUrl` or `ui.playgrounds` | `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" --json` once; then `serve.mjs stop <name...>` for the ones it reports `started`, never the `running` or `reused` ones | every playground and Storybook answers on this checkout's port with the services it needs; report each that does not come up with its note and log path, and each with no start command (the fix is the command read from its Nx target or `package.json` script, with `{port}`). `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/server-ports.mjs"` exits 1 when a start never passes `{port}` while linked worktrees exist (a note before the first one): every worktree's server then takes the main checkout's port. Each is a finding with the exact edit it prints (for an Nx target, `--port={port}` appended), applied after the yes |

An empty command is fine (the hooks skip it); say so only when the stack now has the tool it would run.

A command or `package.json` script with an unquoted `**` glob (`node --test src/**/*.test.mjs`) is a finding: npm runs it through `sh`, which reads `**` as `*`, so files in deeper folders are skipped and the run still passes. The fix is to quote the glob so the tool expands it.

### 3. Dependencies and add-ons

- Project dependencies installed and in sync with the lockfile, using the package manager's own check (for example `npm ls --depth=0`, `pnpm ls --depth=0`, `./mvnw -q -o dependency:resolve`); a missing or mismatched package is the finding, and the fix is the install command, run after the yes.
- **Add-ons:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" check` reports each binary, its version and its wiring in this project (codegraph's MCP server, index and prompt hook, RTK and whether it is the real one, the packs' MCP servers); `addons.mjs plan` names the fix, which `apply` runs after the person's yes. For codegraph, also compare the index with the last commit that touched source files (`codegraph status`); an older index is stale, and the fix is to re-index.
- **Project rules and copies:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"` lists skills `stackSkills` names that are missing and pack skills older than the plugin's pack (fix: its `--update` command); `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-context.mjs" --json` lists in `withoutSkill` the stack parts that arrived with no pack and no project skill (a new framework, runtime or language), each a finding whose fix is the skill `setting-up-projects` writes for it (research, caveats with checks, `paths`) after the yes; `config.mjs for <file>` on one file per library shows no `missingSkills`, so the reviewer finds every rule it should apply; `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/mirror.mjs" check` exits 0 when `mirror` is set; `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/git-hook.mjs" status` says whether commits made by hand are checked.
- **Companion plugins:** `addons.mjs check` lists context-mode as installed and on for this project, unless `addons.plugins.skip` names it; the fix is `addons.mjs apply --only plugins` after the yes. They are not plugin dependencies, so a missing one only loses what it adds.
- **Project hooks:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/hook-portability.mjs"` exits 1 when a hook or the status line in the committed `.claude/settings.json` runs on one system only (a `.cmd`, `.bat`, `.exe` or `.ps1` program, a `C:\` or `%VAR%` path, an absolute path of one machine); everyone who clones the project runs that file, in Git Bash on Windows and in sh on macOS, Linux and WSL. Each is a finding with its advice. The fix is `hook-portability.mjs --fix`, after the person's yes, since the file is committed; it rewrites only the safe cases and names the rest. A codegraph hook goes through `addons.mjs apply --only codegraph` instead.
- **WSL:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/wsl-check.mjs"` reports nothing outside WSL. A repository under `/mnt/<drive>/` is a finding (slow file access across the Windows boundary, watchers miss changes, line endings and permissions differ); the fix is a clone inside the distro (`~/dev`). With more than one distro running and `worktree.portShift` 0, a note: the distros share one network, so each distro that runs a project needs its own `worktree.portShift` in its user file (0, 100, 200); ports a project's own commands fix without `{port}` still conflict.
- **Permissions:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/permission-conflicts.mjs"` exits 1 when a `deny` or `ask` rule in the project's or the user's Claude Code settings matches a command the flow runs (a check, a changelog validation, the push command, the plugin's own scripts). Report each with the rule, the file and the command; the fix is a narrower rule or an `allow` for that command, after the person's yes. A deny rule also matches text inside a script that a sandbox tool runs, so name the commands such a rule may catch.
- **Deliveries pipeline step:** only when `deliveriesInGit` is true and `deliveriesOnMerge` is `pipeline`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/strip-deliveries.mjs" --installed` exits 1 when the copy in `.zero-friction/bin/` is missing or older than the plugin's; the fix is `strip-deliveries.mjs --install` and a commit of the copy.
- **Unstable tools:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/unstable.mjs"` lists checks whose tool crashed natively and ran once more. A command with crashes is a finding: name the tool and its version, and the fix is its latest version (look up whether it fixes the crash) or, while none does, nothing; a crash that also failed again is a check the gate failed on.
- **CI setup:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/ci-config.mjs"` exits 1 with each finding and its fix (a pipeline that runs twice per pull request commit, no concurrency group, build outputs such as `*.tsbuildinfo` tracked by git, a root config Nx's cache does not read); a fix that changes what CI runs is a question with the recommendation.
- **Nx cache switches:** in an Nx workspace, `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/cache-flags.mjs"` exits 1 when the repository's own instructions (skills and rules under `.claude/` and `.agents/`, `AGENTS.md`, `CLAUDE.md`) tell agents to set `NX_NO_CLOUD=true` or `--no-cloud` (with Nx Cloud connected in `nx.json`), `--skip-nx-cache`, `NX_SKIP_NX_CACHE` or `NX_DAEMON=false`. Each line is a finding: every session that follows it runs past the cache CI filled. The fix is to reword that line to the case it is for (a measured cold run, no token, a fallback pipeline), after the person's yes; a line that says not to use the flag is not counted.
- **Angular templates in the type check:** in an Angular project, `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/angular-typecheck.mjs"` exits 1 when a project's `typecheck` target or an `affectedChecks` command misses the templates (`tsc` in any form, the `typecheck` Nx infers, `ngc` on a solution or spec tsconfig, `strictTemplates: false`). Each is a finding: the check passes and the build later fails on the template. The fix is the command it names, after the person's yes.
- **Failure reports:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/telemetry/telemetry.mjs" status`, reported in one line and only when they are on: a note when reports are pending and the last send failed (the line says why: the relay could not be reached or refused them; they wait on the machine and the next day's try needs nothing from the person), or that they stay on the machine because `telemetry.endpoint` is empty. Never propose turning them on: that is the person's own choice, asked once by `setting-up-projects`.
- **Machine memory:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" list --since-review`; notes about the project found only on this machine go to `promoting-machine-memory`.
- **Playwright:** only when `ui.storybookUrl` or `ui.playgrounds` is set; `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/check-browser.mjs"` exits 3 when Playwright is missing and 5 when no browser starts; it opens no page and writes no file. When video is on (`evidence.video.enabled` not false), `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"` exits 1 when nothing can record video on this machine (Playwright older than 1.59 and no ffmpeg build); the fix is `npx playwright install ffmpeg` or a Playwright update, after the person's yes. `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" check` also lists Atlassian MCP servers still on the v1 endpoint (switched to v2 by Atlassian on 2027-03-01; move it now); the fix is `addons.mjs apply --only mcp` after the person's yes, then a new login for an OAuth server (a server with its own auth headers keeps them, and an org admin must allow API-token auth for v2). It also says when ffmpeg is not found (no joined scenes, fixed captions, mp4 or music; the fix is `addons.mjs apply --only ffmpeg` after the person's yes), when `evidence.ffmpeg` or `ZF_FFMPEG` points to a path that no longer exists (a warning: the next ffmpeg found is used; offer the `config.mjs unset` the note names, `--user` or `--project`), and when `evidence.audio.music` points to a file that does not exist.
- **Commits and changelog:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" detect`. Report when the config says `conventional` and nothing checks the message that reaches the base branch (no lint tool, hook or pipeline check, and `landing` is squash), when fewer than half of the last commits follow the convention in effect, when a deprecated tool is in use (standard-version, conventional-changelog-cli), and when `changelog.preview` fails.
- **Git host and tracker:** the connection in `gitHost.connection` and `tracker.connection` answers a read-only call (for example `gh auth status`, `glab auth status`, or listing one item through the MCP server). A failure here usually means an expired login or token. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"`: for a REST connection it says whether the token (and, for Atlassian, the account email) is set, and where to create one with which permissions; report a missing one with that guide, as `setting-up-projects` "Tokens" says. Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/tracker/issue-updates.mjs" policy`: report its notes (an `auto` that does not count) and, when the connection lists transitions, any `status:` action whose name the workflow does not have.

### 4. Deliveries

`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs" --json`: list deliveries older than `staleDeliveryDays` and those with pending decisions. Each gets one line: continue it, or close it with `close-plan.mjs <id>` (on the person's word, since it deletes the plan).

### 5. Docs in another format

`node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/detect-docs.mjs" --json`. Ignore the plugin's own `docs/` structure and formats the person chose to keep as reference or leave alone (`docsKeptAsReference` in the config). Anything new gets the three choices from `setting-up-projects` step 6: migrate, keep as reference, leave alone. A `counts.flatSpecs` above zero means specs still in the flat layout (`<area>/<subject>.md`); the fix is `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" plan`, then `migrate` after the yes.

## Report

One message, in the person's language, with only what failed or needs attention (no section or list of what passed: one closing line with the count is enough), as a table: check, what is wrong, proof (command and exit code), proposed fix. Under it, numbered questions for the fixes, each with a recommendation, so "yes" applies them all. A proposed replacement command must already work in the project: take it from `package.json` scripts or a tool present in `node_modules/.bin`, and run it once on the same sample file before proposing it; never propose a tool that is not installed. A tool that `npx` runs only from its own download cache is not installed. When the config names a tool the project lacks, the fix is the working command; installing that tool is a separate question, after it. When everything passes, one line: how many checks ran and that all passed.

Fixes change the project (config edits, installs, re-indexing), so they wait for the yes. A fix to a command is verified by running the check again.

## Examples

1. The project moved from ESLint to oxlint but `lintFile` still says `npx eslint {file}`. → Row: "lintFile: eslint not installed; proof: exit 127", fix: "set lintFile to the oxlint command from package.json", question 1 with that as the recommendation. Acceptance: the config is edited only after yes, and the check is rerun and passes.
2. Everything passes. → One line, such as "14 checks ran, all passed." Acceptance: no table, no list of passing checks.
3. A `specs/001-login/spec.md` folder appeared after setup. → Row under docs with the three choices; recommended: migrate. Acceptance: `migrate-docs.mjs` is not run until the person chooses.

## Maintenance

- Sources: `dev/SPEC.md` sections "Saúde e melhoria" and "Setup do projeto"; [codegraph](https://github.com/colbymchenry/codegraph); [RTK](https://github.com/rtk-ai/rtk); [context-mode](https://github.com/mksglu/context-mode).
- Known limits: codegraph's status command is not named in the spec, so the check reads it from `codegraph --help`. codegraph 1.6.7 links Angular routes and template child components; dependency injection is not documented, so confirm DI impact with Grep, and a fresh index can still miss those links. The format check assumes the repository is formatted with `formatFile`; a repo that never was will show every file as changed.
