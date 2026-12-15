---
name: setting-up-projects
description: Sets up zero-friction in a project, once and again when the stack changes. Reads the project, researches the stack and the ways to connect the git host and tracker, sends one briefing with every question numbered and a recommended answer, then generates .zero-friction/config.json, stack skills, .worktreeinclude, the docs/ structure and the AGENTS.md block, installs codegraph (and RTK only with an OK), and detects existing docs (OpenSpec, mattpocock, Spec Kit, custom) to migrate only after the person's yes. Use when the person says "set up", "install zero-friction here", "configure the project", "migrate our docs", when the session says the project is not set up, or after a stack change, and when the person asks which token the plugin needs or what to fill in /plugin configure. Not for checking that an existing setup still works (checking-health), proposing new skills or hooks from repeated work (improving-friction), or writing one spec (writing-specs).
---

# Setting up projects

Setup turns an unknown project into one the plugin can work in: it learns the commands, the host, the tracker and where docs live, and records them in `.zero-friction/config.json`, so the other skills never assume a stack. It runs in six steps. Until the person answers the briefing (step 3), only read: no file written, nothing installed, no script that writes. Running `detect-docs.mjs` and `detect-stacks.mjs` is fine because they only read.

If `.zero-friction/config.json` already exists, this is a rerun: read it first with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get` (the whole config, resolved over the template), compare it with what step 1 finds, and in the briefing ask only about what changed. Keep manual edits in generated files; show a diff instead of overwriting.

## 1. Read the project

Look, do not ask, for each of these; [references/config.md](references/config.md) lists where each signal usually lives and which config field it fills:

- package manager and lockfile, workspace tool (Nx or similar), languages; the projects of the workspace and the type of each (app or library). `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs"` prints the list from Nx, package.json or pnpm workspaces, Gradle or Maven and writes nothing;
- generators and scaffolding the project already has: `node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs"` (Nx local and plugin generators, Angular schematics, Plop, turbo gen, mason bricks, JHipster, Gradle tasks, package scripts) only reads;
- test runner, linter and formatter, and the scripts that run them (`package.json` scripts, `Makefile`, build files);
- git host (from `git remote -v`), base branch (`git symbolic-ref refs/remotes/origin/HEAD`), CI files;
- tracker (issue keys in `git log` and branch names, links in the README);
- apps that work as playgrounds, Storybook or a similar tool, a design system source (tokens file, Figma links, MCP config);
- existing skills and agent files (`.claude/skills/`, `AGENTS.md`, `CLAUDE.md`);
- existing docs: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/detect-docs.mjs" --json`. On a rerun, `counts.flatSpecs` above zero means specs still in the old flat layout (`<area>/<subject>.md`).
- stacks that have a ready-made pack (Nx, Angular, Spring Boot, Flutter, JS/TS lint and format, component workshops) and domain packs that fit what the project builds (accessibility, screen composition, web performance, API design, security, database migrations, observability): run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-stacks.mjs" --json`. Each result has `kind` (`stack` or `domain`) and, for domain packs, `suggest`: when to recommend it.

A **new empty project** (no source files, only `git init` or a scaffold) has little to read; go straight to a shorter briefing (step 3).

## 2. Research

Use `researching`: the code answers most of step 1; the web (through the `researcher` agent, because pages fill the context) answers current good practice for the stack and the options to connect the host and tracker. Each suggestion carries its cost (a new dependency, a migration, a global setting). Suggest changes in the project's own style; do not switch tools on your own (base rule 3).

## 3. Briefing

One message, in the person's language, with three parts: what you found (short facts, so a wrong guess gets corrected), what you will generate (say that writing the stack skills into `.claude/skills/` and any change to `.claude/settings.json` run through a plugin script, which Claude Code may ask them to approve), and the numbered questions, each with a recommended answer so that "yes" accepts them all. Ask only what changes what will be generated; a fact the code shows is stated, not asked. The items, their recommendations and when to skip each are in [references/briefing.md](references/briefing.md):

tracker and connection; PR or delivery branch (and connection); plans in git or ignored; language of specs and of release text (stated as the language the person writes in, asked only when that cannot be told); the projects and the type of each, app or library (a library gets `authoring-skills` for its usage skills; a workspace can mix both); playgrounds and what each covers; design system source and sweep frequency; pipeline guide and Nx Cloud; RTK; stack packs to install and which of their suggestions to adopt; domain packs to install, each with the reason it fits this project; official MCP servers the packs name; adopting Nx when the workspace does not use it (a suggestion with benefit and cost, never adopted by setup); for each docs format found, migrate, keep as reference or leave alone; on a rerun with flat specs, move them to one folder per subject.

For a new empty project the briefing keeps only: app or library, PR or delivery branch (and host), plans in git or ignored, tracker; the languages are stated as facts.

## 4. Generate (after the answers)

1. **`.zero-friction/config.json`** from `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.json`, with every field filled from step 1 and the answers ([references/config.md](references/config.md)). Copy `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.schema.json` next to it as `.zero-friction/config.schema.json`, so editors check the file through its `$schema` line. Fill `projects` with `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs" --write` once the file exists: it reads Nx (with each project's tags), package.json or pnpm workspaces, Gradle `settings.gradle` includes or Maven modules, merges the list, keeps each project's own fields and reports projects the workspace no longer has. Fill `generators` from `node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs" --json`: one entry per generator the team uses, with `creates` globs for the files it makes, so the write hook points to it instead of a hand-written copy. Leave out generators of plugins nobody uses here. Commands come from what the project already runs; leave a command empty rather than guess, because the hooks skip empty commands but block on a wrong one. Tokens go into the plugin's options, never into this file (see [Tokens](#tokens)).
2. **Stack skills** in `.claude/skills/<name>/`, one per stack part found (framework, backend language, workspace tool, lint and format, tests, stories). Never write under `.claude/skills/` with Write or Edit, and never `mkdir` there: Claude Code asks for approval before its own tools change `.claude/`, and with nobody to approve (`claude -p`, a scheduled run) the write fails and leaves an empty folder. Draft everything under `.zero-friction/stack-skills/` and let the script move it in one Bash call:
   - `fill.json`: `{ "<pack name>": "<markdown>" }`, the body of each accepted pack's "## This project" section: the project's real pattern files and commands, the deviations, the suggestions the person adopted and the ones they declined (so agents stop offering those). Read the pack's section in `${CLAUDE_PLUGIN_ROOT}/stacks/<pack>/SKILL.md` to see what it asks for. The pack's good practice stays as suggestions with their cost, never as rules the code does not follow yet.
   - `<name>/SKILL.md` for a stack part with no pack, written from scratch in English following `authoring-skills`, with the project's real conventions and file examples.
   - Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/install-stack-skills.mjs" --skills <packs> --fill .zero-friction/stack-skills/fill.json --drafts .zero-friction/stack-skills` (drop `--drafts` when there is no from-scratch skill). It writes each skill next to its target and swaps it in, so a failure leaves no half-written folder; it removes the drafts folder once all are in, prints a suggested `stackSkills` map, which you narrow to the project's folders, and exits 3 while a "This project" placeholder is still unfilled.
   Map every skill in `stackSkills` (glob → skill names), or in a project's own `stackSkills` when it holds only to that project, so `config.mjs for <file>` lists it and the `implementer` and `reviewer` load it.
3. **Project hooks** in `.claude/settings.json` only when the briefing asked for one; the plugin's hooks already read the commands from the config.
4. **`.worktreeinclude`** from `scripts/setup/templates/worktreeinclude`, plus the ignored files step 1 found that a worktree needs to run (env files, local settings).
5. **`docs/` structure:** `paths.specs` with the areas that fit the project (for example `foundations/`, `shared/`, `components/`, `packages/`, `project/`), `paths.decisions`, and `paths.glossary` from `scripts/docs/templates/glossary.md`. Each subject later gets its own folder, `<area>/<subject>/spec.md`. With no docs to migrate, the area folders start empty; specs are written when a request touches a subject, or now only for subjects the person named.
6. **`AGENTS.md` block:** run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/agents-block.mjs"` after the config is written, with `--reference <folder>` for each folder of docs kept as reference. It fills the template with the folders the config names (specs, ADRs, glossary, a library's own ADRs), replaces what sits between the `zero-friction` markers or appends the block, and creates `AGENTS.md` if missing. Run it again whenever `paths` change. Verify: the block printed names the same folders as `config.mjs get paths`.
7. **`.gitignore`:** add `.claude/worktrees/` and `.zero-friction/captures/`, and `.zero-friction/deliveries/` when plans stay out of git.

Verify, before saying setup is done: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"` exits 0, meaning every name in `stackSkills` has a `SKILL.md` with no placeholder left and no empty skill folder remains. When it exits 1, run the `fix:` command it prints once; if the skill is still pending (the write was blocked), do not report setup as done: say which skills are pending and quote the exact `fix:` command for the person to run, or to approve in an interactive session. Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get version` prints no "not set up" line on stderr; `grep -c "zero-friction:start" AGENTS.md` prints 1; `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/lint-skill.mjs" .claude/skills/*` passes.

## 5. Install add-ons

- **Auto-update:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/enable-autoupdate.mjs"` (add `--repo owner/name` when `.claude/settings.json` does not declare the zero-friction marketplace yet). Third-party marketplaces do not auto-update by default. The script sets `autoUpdate: true` on the marketplace and declares the context-mode marketplace, so a teammate who clones the project gets both. Updates reach installed copies only when `version` in `plugin.json` goes up.
- **context-mode** comes as a dependency of the plugin; only check that it is listed in `/plugin`.
- **codegraph**, scoped to the project: `codegraph install --yes --target=claude --location=local`, then `codegraph init`.
- **RTK** only when the briefing answer was yes, because it changes the global `settings.json` for every project on the machine: `rtk init --global --auto-patch`.
- **Video recorder** when `ui.storybookUrl` or `ui.playgrounds` is set and `evidence.video.enabled` is not false: `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"`. Exit 1 means Playwright's own ffmpeg build is missing from its browsers cache (it is not the system ffmpeg): offer `npx playwright install ffmpeg` and run it only on the person's yes. Say that it is needed once per machine and Playwright version, the CI runner included when evidence is recorded there, and that without it videos become a strip of numbered frames. Exit 3: Playwright is not installed, which `checking-health` reports.
- **Official MCP servers** named in the `mcp` field of the installed packs' `stack.json` (Nx, Angular, Dart and Flutter, Storybook, Spring Tools), only when the briefing said yes, with the install command from that field; the pack's SKILL.md already says how to use it.

Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" validate`, which checks the config against the schema and flags project paths that do not exist, then `checking-health`. It proves that each command in the config runs and each add-on answers; fix what it reports before handing over.

## 6. Existing docs

Detection already ran in step 1 and the choice was made in the briefing. Per format:

- **Migrate:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/migrate-docs.mjs" --plan`, read the old docs for the questions they leave open, then show the mapping in plain language with those questions (numbered, with recommendations) and wait for the yes; edit `.zero-friction/migration.json` with the person's corrections; then `--apply`. The migration goes in its own PR, separate from the setup. Details and how to explain the mapping: [references/docs-migration.md](references/docs-migration.md).
- **Keep as reference:** nothing is moved; the AGENTS.md line from step 4 tells every agent to read the old docs and write only in the new format. Add the format's name to `docsKeptAsReference` in the config, so the session start stops offering it; do the same for **leave alone**.
- **Leave alone:** nothing.
- **Flat specs** (rerun, `counts.flatSpecs` above zero, when the person said yes): `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" plan` lists the moves and writes nothing; show them, then `spec-layout.mjs migrate` moves each spec to `<area>/<subject>/spec.md`, splits its "Terms" section into `glossary.md`, rewrites links in `docs/` and `AGENTS.md`, and rebuilds the glossary index. It goes in its own PR, like a migration.

## Tokens

The plugin has three options, set in the `/plugin configure zero-friction@<marketplace>` dialog: the git host token, the tracker token and, for Bitbucket or Jira, the Atlassian account email. All three are optional: only a connection that goes through the REST API needs them. A logged-in CLI (`gh`, `glab`) or an MCP server keeps its own login, and the options stay empty.

Guide this in the conversation; the dialog alone gives the person no idea what to fill. After the briefing (and whenever the person asks which token is needed), run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"`. It reads the config (or takes `--git-host`, `--git-connection`, `--tracker`, `--tracker-connection` before the config exists) and says, per connection, whether a token is needed, which kind, where to create it, the minimum permissions, and whether it is already set. Exit 1 means a needed one is missing. Then tell the person, in their language:

1. whether anything is needed; when nothing is, say the options stay empty and why (the CLI or MCP login);
2. for each needed token: which one, the page to create it, the permissions to tick, and an expiry date to choose;
3. to paste the value only in the `/plugin configure` dialog (the value goes to the system credential store), never in the chat or a file, because the chat is kept and a file can be committed;
4. that the values reach the plugin's scripts at the next session start or `/clear`, as `ZF_GIT_HOST_TOKEN`, `ZF_TRACKER_TOKEN` and `ZF_API_USER`.

If the person pastes a token in the chat anyway, do not use or repeat it: say it is now in the conversation history and recommend revoking it and creating a new one for the dialog. Never print a token, and never put one in the config, a command line or a file.

## Finish

Commit the setup on its own branch and hand it to `delivering`. Then one short message: what was generated, what was installed, and anything that failed in `checking-health`.

## Examples

1. Nx workspace with an Angular library and `openspec/` (8 specs, 15 changes). → One briefing with facts, the files to generate and about eight numbered questions, including "OpenSpec found: migrate, keep as reference or leave alone? Recommended: migrate". Acceptance: no file exists under `.zero-friction/` or `docs/` before the reply; after "yes", `migrate-docs.mjs --plan` runs, the mapping is shown in plain words, and `--apply` runs only after a second yes.
2. Empty folder with only `git init`. → A briefing of at most five questions; config with empty commands; `docs/specs/` with no spec files, `docs/adr/`, `docs/GLOSSARY.md` from the template. Acceptance: no migration step and no question about playgrounds, design system or pipelines.
3. Person answers "no" to RTK. → codegraph is installed for the project; `rtk` is never run. Acceptance: the global `~/.claude/settings.json` is unchanged.

## Maintenance

- Sources: `dev/SPEC.md` sections "Setup do projeto", "Limites da plataforma" and "Travas por hook"; [OpenSpec](https://github.com/Fission-AI/OpenSpec); [Spec Kit](https://learn.microsoft.com/en-us/training/modules/spec-driven-development-github-spec-kit-enterprise-developers/3-examine-github-spec-kit); [codegraph](https://github.com/colbymchenry/codegraph); [RTK](https://github.com/rtk-ai/rtk); [context-mode](https://github.com/mksglu/context-mode).
- Date: 2026-12-12.
- Known limits: whether codegraph understands Angular templates and dependency injection is not confirmed. context-mode (Elastic License 2.0) and parts of RTK (BUSL-1.1) allow internal use but are not open source in the strict sense; mention it when a team cares. Stack skill names follow the gerund rule of `authoring-skills` (`writing-angular-components`, not `angular`).
