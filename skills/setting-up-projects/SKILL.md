---
name: setting-up-projects
description: Sets up zero-friction in a project after one briefing — .zero-friction/config.json, stack skills, docs/, the AGENTS.md block, add-ons and doc migration. Use for "set up", "install zero-friction here", "configure the project", "migrate our docs" (OpenSpec, Spec Kit), which token the plugin needs, what to fill in /plugin configure, a stack change, or a project not set up. Not for checking a setup (checking-health), repeated work (improving-friction), or one spec (writing-specs).
allowed-tools:
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-stacks.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-context.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/detect-docs.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs" *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" list*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for *)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"*)
  - Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"*)
---

# Setting up projects

Setup turns an unknown project into one the plugin can work in: it learns the commands, the host, the tracker and where docs live, and records them in `.zero-friction/config.json`, so the other skills never assume a stack. It runs in six steps. Until the person answers the briefing (step 3), only read: no file written, nothing installed, no script that writes. `detect-docs.mjs`, `detect-stacks.mjs` and `detect-context.mjs` only read.

Settings come in three layers, a higher one winning: the plugin's template, the person's **user file** (`config.mjs where` prints its path; what they decided once for every project on the machine) and the project's `.zero-friction/config.json` (committed, shared by the team). Keys that describe the project or hold the team's rules are read only from the project file and `config.mjs set --user` refuses them: `projects`, `commands`, `gates`, `fullCheckBeforePush`, `paths`, `gitHost`, `tracker`, `stackSkills`, `tagRules`, `generators`, `designSystem`, `deliveriesOnMerge`, `worktree` except `worktree.dir` and `worktree.portShift`, `ui`, `mirror`, `files`, `commits`, `reuse`, `evidence.visualChangeGlobs`, `docsKeptAsReference` ([references/config.md](references/config.md#layers)). Read the user file first with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" list --origin`: a value marked `[user]` is stated as a fact ("specs in Portuguese, your default"), not asked again.

If `.zero-friction/config.json` exists, this is a rerun: read it with `config.mjs get` (the whole config, resolved), compare it with what step 1 finds, and ask only about what changed. Keep manual edits in generated files; show a diff instead of overwriting.

## 1. Read the project

Look, do not ask; [references/config.md](references/config.md) says where each signal lives and which field it fills:

- package manager and lockfile, workspace tool, languages, and the projects with the type of each (app or library): `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs"` prints them from Nx, package.json or pnpm workspaces, Gradle, Maven, Cargo or `go.work`;
- generators the project already has: `node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs"`;
- test runner, linter, formatter and the scripts that run them; git host, base branch (`git symbolic-ref refs/remotes/origin/HEAD`), CI files; tracker (issue keys in `git log` and branch names);
- playgrounds, Storybook or a similar tool, a design system source; how each starts (the `serve`/`storybook` target, the package script) and what it calls at run time (an API or mock server, its start, port, health URL and the environment it needs, such as a Spring profile or a `.env.example`), all recorded in `ui.playgrounds`, `ui.storybookStart` and `ui.services`;
- existing skills, agent files and the project's own flow scripts (commit, push, ports, mirror copies, frozen files): each one the plugin covers through config becomes a config key, so the script can go;
- existing docs: `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/detect-docs.mjs" --json` (`counts.flatSpecs` above zero on a rerun: specs in the old flat layout);
- packs: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-stacks.mjs" --json` (`kind` `stack` or `domain`; a domain pack's `suggest` says when to recommend it);
- everything else: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-context.mjs" --json` lists the stack parts no pack covers (`withoutSkill`, with dimensions and known caveats), protocols, databases, AI APIs, connections found, `missing` connections with their question, and `limitations` (a git host the plugin's scripts do not reach, such as Azure DevOps). Its `warning` means the folder is not a git repository and looks like a home folder: confirm the folder before going on ([references/unlisted-stacks.md](references/unlisted-stacks.md), [references/connections.md](references/connections.md)).

A **new empty project** (`empty: true`) has nothing to read, so its goal is the input: research it as [references/unlisted-stacks.md](references/unlisted-stacks.md#empty-folder) says and keep the shorter briefing.

## 2. Research

Use `researching`: the code answers most of step 1; the web (through the `researcher` agent) answers current good practice and the options to connect the host and tracker. Each suggestion carries its cost (a dependency, a migration, a global setting), in the project's own style; never switch tools on your own (base rule 3).

Size the research to the briefing: at most three researchers, started in one message, only for parts with real code weight in `withoutSkill`, plus one for the `missing` connections and the MCP servers, CLIs and versions the briefing will propose (current endpoint, install command, latest release, with a dated official source). A pack's facts with a dated source under six months old are stated as they are, not researched again ([references/unlisted-stacks.md](references/unlisted-stacks.md#research-per-part)). Where research finds a change (a new endpoint, a vendor plugin replacing a server, a retired auth method), the briefing uses the new form and says what changed; a newest source older than six months is marked "old source"; send `improving-friction` a note for each change. Then hold the code against the caveats found: each place that already walks into one goes into "What I found" with its file, as a suggestion or backlog item; setup fixes none.

## 3. Briefing

One message, in the person's language: what you found (short facts, so a wrong guess gets corrected), what you will generate (say that the stack skills and any change to `.claude/settings.json` are written by a plugin script, which Claude Code may ask them to approve), and numbered questions, each with a recommended answer so that "yes" accepts them all. Ask only what changes what gets generated; state what the code shows. The items, their recommendations, when to skip each and where each answer goes (this project, or the person's default in the user file) are in [references/briefing.md](references/briefing.md), with two examples.

Three lines are always there when they apply, because they reach past this checkout: each third-party installer in item 13 with its exact command and what it runs or accepts (codegraph and RTK are off unless the person says yes to their line); the auto-update line (item 22), which changes the committed `.claude/settings.json` for every teammate; and each limitation from `detect-context` (an unsupported git host means deliveries as branches and PRs by hand).

For a new empty project the briefing keeps only: what it is for (asked alone first when the message does not say), two or three stack options with a recommendation and their costs, app or library, PR or delivery branch (and host), plans in git or ignored, tracker and what happens on issues handed over. Setup does not scaffold the chosen stack: that is the first delivery.

## 4. Generate (after the answers)

Detail for each step: [references/generating.md](references/generating.md).

1. **`.zero-friction/config.json`** from the template, with only the keys step 1 and the answers set (a key equal to the template's stays out, so a template change still reaches the project), and every `commands` key written out, empty ones included; a JavaScript project starts from `scripts/config/templates/commands-js.json`, kept only for the tools it has. User answers go through `config.mjs set <key> <value> --user`. Copy the schema next to it, fill `projects` with `workspace-projects.mjs --write` and `generators` from `list-generators.mjs --json`. Failure reports (item 21): `telemetry.enabled true --user` only on a yes to that item; any other answer writes `false --user`.
2. **Stack skills:** draft under `.zero-friction/stack-skills/` (never Write, Edit or `mkdir` under `.claude/skills/`), then `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/install-stack-skills.mjs" --skills <packs> --fill .zero-friction/stack-skills/fill.json --drafts .zero-friction/stack-skills`. Map every skill in `stackSkills`, narrowed to the project's folders, then `install-stack-skills.mjs --repath`.
3. **Project hooks** in `.claude/settings.json` only when the briefing asked for one, portable (`hook-portability.mjs`); `gates` from the decision records; `permission-conflicts.mjs` for rules that block the flow.
4. **`.worktreeinclude`** and the briefing's `worktree.dir` and `worktree.install`.
5. **`docs/` structure:** `paths.specs` with the areas that fit (for example `foundations/`, `shared/`, `components/`, `packages/`, `project/`), `paths.decisions`, and `paths.glossary` from `scripts/docs/templates/glossary.md`. Each subject later gets its own folder, `<area>/<subject>/spec.md`; with no docs to migrate, the areas start empty.
6. **`AGENTS.md` block:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/agents-block.mjs"` after the config exists (`--reference <folder>` for each folder kept as reference); run it again whenever `paths` or `commands` change; `agents-block.mjs --check` exits 0 once the block matches the config. **Other agents** (item 18 yes): `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/other-agents.mjs" setup --agents <codex,gemini>` (`--link` when this machine has Gemini CLI); verify with `other-agents.mjs check`.
7. **Deliveries stripped on merge** (item 3 chose the pipeline): [references/deliveries-out-of-base.md](references/deliveries-out-of-base.md).
8. **`.gitignore`:** `.claude/worktrees/` (or the `worktree.dir` folder when inside the repository), `.zero-friction/captures/`, `*.tsbuildinfo`, and `.zero-friction/deliveries/` when plans stay out of git; the codegraph step adds `.codegraph/` itself.
9. **Commit-msg hook:** with the `conventional` convention and no hook of the project's own, `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/git-hook.mjs" install`.
10. **Stack skills older than their pack** (a rerun after a plugin update): `install-stack-skills.mjs --update` refreshes the pack's text and keeps "This project".

Verify before saying setup is done: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"` exits 0. When it exits 1, run the `fix:` command it prints yourself, once; only when your write was blocked and the skill is still pending, say which skills are pending and quote the `fix:` command for the person to run or approve. Then `config.mjs get version` prints no "not set up" line, `agents-block.mjs --check` exits 0, and `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/lint-skill.mjs" .claude/skills/*` passes.

## 5. Install add-ons

The briefing's yes covers what its lines named; setup then installs and wires them unattended, without a second question. Only what the briefing left out, or a step that fails, comes back to the person. Each add-on, what it writes, and the facts behind it: [references/addons.md](references/addons.md).

1. `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" plan`, then `addons.mjs apply`: codegraph and RTK when the person said yes to them, ffmpeg when the project records evidence videos, the Atlassian MCP moved to v2, the packs' MCP servers and plugins, the companion plugins (`addons.plugins.skip` leaves one out).
2. Rerun `agents-block.mjs` when `agents-block.mjs --check` exits 1, so "Commands in this project" lists what the project has now (codegraph and RTK when on).
3. **Cloud sessions:** `addons.cloud.install` in the project file is only the team's suggestion; each person opts in for their own cloud environment (`ZF_CLOUD_ADDONS=1` in its variables, or the script `addons.mjs cloud-script` prints). Say so when they use Claude Code on the web.
4. **Auto-update** (item 22): `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/enable-autoupdate.mjs"` (`--repo owner/name` when the marketplace is not declared yet), which honours `addons.plugins.skip`.
5. **Video recorder** when evidence videos are recorded: `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"`.

Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" validate` (both files against the schema, project paths that do not exist, an empty project value that hides a user value, keys no longer read), then `checking-health`, which proves each command runs and each add-on answers; fix what it reports before handing over.

## 6. Existing docs

The choice was made in the briefing. Per format:

- **Migrate:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/migrate-docs.mjs" --plan`, read the old docs for the questions they leave open, show the mapping in plain language with those questions (numbered, with recommendations) and wait for the yes; edit `.zero-friction/migration.json` with the corrections; then `--apply`, in its own PR ([references/docs-migration.md](references/docs-migration.md)).
- **Keep as reference** or **leave alone:** nothing is moved (for reference, the `AGENTS.md` line tells agents to read the old docs and write only in the new format); add the format to `docsKeptAsReference`, so the session start stops offering it.
- **Flat specs** (rerun, on a yes): `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" plan` lists the moves; show them, then `spec-layout.mjs migrate` moves each spec to `<area>/<subject>/spec.md`, splits its "Terms" into `glossary.md`, rewrites links and rebuilds the glossary index, in its own PR.

## WSL

When the person runs the project inside WSL, read [references/wsl.md](references/wsl.md): the repository inside the distro, credentials per distro for a private fork, memory not shared, `worktree.portShift` per distro, portable hooks, opening the person's editor.

## Tokens

The plugin's options (`/plugin configure`) hold the git host token, the tracker token and the Atlassian email; only a REST connection needs them. After the briefing, and whenever the person asks which token is needed, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"` and guide them as [references/tokens.md](references/tokens.md) says. A token pasted in the chat is never used or repeated: recommend revoking it.

## Finish

Commit the setup on its own branch and hand it to `delivering`. Then one short message: what differs from what the briefing said or the person expects (a failed check, a skill pending, a version research and the lockfile disagree on, a limitation), the problems found in the code with the backlog item of each, and what needs the person, as numbered questions only. No file-by-file list: the commit holds it.

## Examples

1. Nx workspace with an Angular library and `openspec/` (8 specs, 15 changes). → One briefing with facts, the files to generate and about eight numbered questions, including "OpenSpec found: migrate, keep as reference or leave alone? Recommended: migrate". Acceptance: no file under `.zero-friction/` or `docs/` before the reply; after "yes", `migrate-docs.mjs --plan` runs, the mapping is shown in plain words, and `--apply` runs only after a second yes.
2. Empty folder with only `git init`. → A briefing of at most five questions; config with empty commands; `docs/specs/` with no spec files, `docs/adr/`, `docs/GLOSSARY.md`. Acceptance: no migration step and no question about playgrounds, design system or pipelines.
3. Person answers "no" to RTK and "yes" to codegraph. → codegraph is installed for the project; `rtk` is never run. Acceptance: the global `~/.claude/settings.json` is unchanged, and `.claude/settings.json` has no `codegraph prompt-hook`.
4. The user file has `languages.specs: "pt-BR"`, and the person answers "your default" to a 2M token budget. → The spec language is stated as their default; `config.mjs set orchestration.tokenBudget 2000000 --user` runs; the project file has no `languages` or `orchestration` key. Acceptance: `config.mjs get orchestration.tokenBudget --origin` reports the user layer.
5. A Python service on GitHub with a `pyproject.toml`. → The config's `commands` come from its tools (`uv run ruff check {file}`, `uv run pytest {files}`) or stay empty; no `npx` command appears. Acceptance: `config.mjs get commands` shows no Prettier, ESLint or Vitest.

## Maintenance

- Sources: `dev/SPEC.md` sections "Setup do projeto", "Limites da plataforma" and "Travas por hook"; [OpenSpec](https://github.com/Fission-AI/OpenSpec); [Spec Kit](https://learn.microsoft.com/en-us/training/modules/spec-driven-development-github-spec-kit-enterprise-developers/3-examine-github-spec-kit); layers as in git, npm and VS Code ([git config](https://git-scm.com/docs/git-config), [VS Code settings](https://code.visualstudio.com/docs/configure/settings), [XDG base directories](https://specifications.freedesktop.org/basedir-spec/latest/)). Add-on sources and known limits: [references/addons.md](references/addons.md#sources-and-known-limits).
- Date: 2026-12-12; user layer 2026-12-22; add-on facts re-checked 2026-12-23; add-ons opt-in, commands per stack, research cap and detail moved to references on 2027-01-01.
- Stack skill names follow `authoring-skills`: a gerund is suggested (`writing-angular-components` rather than `angular`), and a project that already names skills another way keeps its convention.
