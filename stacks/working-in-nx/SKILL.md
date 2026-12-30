---
name: working-in-nx
description: Guides work in an Nx workspace, local cache hits, nx affected with the right base. Use when a change touches nx.json, project.json or a package.json nx block, or the person mentions Nx, nx init, cache misses, nx affected, run-many, nx reset, inferred tasks, generators, tags, the Nx MCP, or a script as a cached target. Not for setting up CI, Nx Cloud, Atomizer or Ultracache (tuning-pipelines), build speed outside Nx (speeding-up-builds), framework rules (working-in-angular), or stories (writing-stories).
---

# Working in Nx

Nx runs a workspace's tasks from a project graph: it knows which projects depend on which, hashes each task's inputs, and replays a task from cache when the hash was seen before. Almost every "Nx is slow" or "Nx ran everything" problem is a wrong input, a missing output or a wrong base commit. Facts here are from Nx 24.2 (24.2.1, 2026-12-23); check `npx nx report` for the installed version first, because flags and defaults moved in 23.x, 24.0, 24.1 and 24.2.

## Current good practice

- **Read the graph before editing config.** `npx nx show project <name>` prints every target, where each setting came from (plugin, `targetDefaults`, project) and its inputs and outputs. Editing `project.json` blind often overrides a plugin's better inferred values.
- **Prefer inferred tasks from plugins over hand-written targets.** A plugin (`@nx/vite`, `@nx/eslint`, `@nx/jest`, `@nx/next`...) reads the tool's own config and infers command, cache, inputs and outputs, so they stay right when the config changes. Precedence is plugin < `targetDefaults` < project config; override only the field that is wrong.
- **Put shared defaults in `targetDefaults`, exceptions in the project.** One `build` entry with `"dependsOn": ["^build"]`, `"cache": true` and `"inputs": ["production", "^production"]` covers every project. Note that `targetDefaults` inputs replace a plugin's inferred inputs instead of merging.
- **Cache only side-effect-free tasks.** `build`, `test`, `lint`, `typecheck` yes; `serve`, `deploy`, `publish` no, because a replay would skip the side effect.
- **Declare every output.** Files a task writes but `outputs` does not list are not restored on a cache hit, and they can change another task's inputs. See [references/caching.md](references/caching.md).
- **Tag every project and enforce boundaries.** `tags` such as `scope:admin` and `type:ui` plus `@nx/enforce-module-boundaries` (ESLint) or the Conformance rule (any language, free since 24.1) stop imports that would turn the graph into a ball of mud, which also keeps `affected` small.
- **Use the Nx plugin's executor when it wraps the tool.** Before pointing a target at a framework builder directly (`@angular/build:library`, a Vite or Jest builder), look in the installed plugin, `node_modules/@nx/<plugin>/executors.json`, `generators.json` and `migrations.json`, for an executor that wraps it and a generator that converts to it: they keep Nx's incremental builds and its remapping of buildable libraries to their outputs, which a bare builder leaves to hand-written tsconfig paths. Nx 24.2's `@nx/angular:library` and `nx g @nx/angular:convert-to-library-executor <project>` are one case. The installed version decides, not this file or the project's notes.
- **Generate, do not copy.** `npx nx g <plugin>:<generator> ... --dry-run` first, then without `--dry-run`. A generator writes config, tags and tsconfig paths consistently; a copied folder carries the wrong project name and cache settings.
- **Keep generated config in sync.** Run `npx nx sync` after changing project references; `npx nx sync:check` fails when TypeScript project references or other synced files are stale.
- **Run commands through Nx.** `npx nx test my-lib` instead of `cd libs/my-lib && npx vitest`, so the cache and dependency order apply. A package script that is not a target can be wrapped: `"test": "nx exec -- node ./run-tests.js"`.

When the project does not follow one of these yet, offer it with its cost (for example: "tagging 40 projects and turning on the boundary rule is about an hour, and existing violations have to be fixed or allow-listed first") and leave the choice to the person.

## Fast builds (local)

1. **Measure first.** Time a cold run and a warm run of the same command and note the cache line Nx prints ("read the output from the cache ... for X out of Y tasks"). X/Y on a warm run with no edits should be Y/Y; anything less is a cache miss to explain. Method and commands in [references/caching.md](references/caching.md).
2. **Affected only.** `npx nx affected -t lint test build` compares against `defaultBase` (usually `main`) plus the working tree. Since Nx 24 affected is task-based (a spec-only change runs `test` and skips `build`), but `nx migrate` sets `affected.legacy: true` on upgraded workspaces; removing that entry is a suggestion with its cost (fewer tasks run, so inputs have to be right). `--explain` shows why each task was picked. Locally, base it on `origin/main` after `git fetch` when local `main` is stale.
3. **Fix inputs** so test files, stories and docs do not invalidate builds (`production` named input), and add runtime inputs such as `node --version` only where the output depends on them.
4. **Parallelism.** The default is 3 tasks at once; raise it with `"parallel"` in `nx.json`, `--parallel=N` or `NX_PARALLEL`, and confirm with `NX_PROFILE=profile.json` that workers were actually busy. When many tasks wait on one project, splitting that project helps more than more workers.
5. **Keep the daemon on locally.** It keeps the graph in memory between commands. In a Claude Code sandbox, allow the Nx socket dirs (see [references/caching.md](references/caching.md)) instead of turning it off.
6. **`npx nx reset`** clears the local cache and workspace data and stops the daemon. Use it for a stale graph or a corrupt cache, not as a routine step: the next run is cold.

The local cache lives in `~/.nx/<id>/cache` since 23.2 and is shared by every checkout, so git worktrees reuse the main checkout's cache. The plugin's `full-check.mjs` prints each item's time and cache line and, after a pass, runs `nx run-many` items as `nx affected` ([references/caching.md](references/caching.md#measuring-before-and-after)). CI side (Nx Cloud remote cache, workers, Atomizer, Ultracache, self-healing CI): see the core skill `tuning-pipelines`; the [bridge section](references/caching.md#bridge-to-ci) here says what local config it depends on. Applying a Self-Healing fix to a PR the agent opened (locally, amended when the project lands one commit per branch), a format check as an Nx task, and when the Atomizer does not pay off: [references/self-healing-ci.md](references/self-healing-ci.md).

## Tests

The runner comes from the project's test plugin (Jest, Vitest, Playwright, Cypress...); Nx only orchestrates. Fast feedback, in order:

- the one project you edited: `npx nx test <project>`; extra arguments after `--` go to the runner, for example a single file;
- everything your change reaches: `npx nx affected -t test`;
- the full suite before handing over a large change: `npx nx run-many -t test`.

Test targets usually use `default` and `^production` as inputs, so editing a spec reruns only that project's tests.

## Scripts as targets

A script the team runs by hand (`node scripts/gen-icons.mjs`, a codegen, a docs build) gets Nx's cache and dependency order only when it is a target. In a JS workspace, a package.json script becomes a target as soon as the package has an `"nx": {}` block; to cache it, give it inputs and outputs there:

```json
"scripts": { "icons": "node ./scripts/gen-icons.mjs" },
"nx": { "targets": { "icons": { "cache": true, "inputs": ["{projectRoot}/icons/**/*.svg", "{projectRoot}/scripts/gen-icons.mjs"], "outputs": ["{projectRoot}/src/generated/icons"] } } }
```

- Outside JS (a Gradle, Python or shell step), write the target in `project.json` with `nx:run-commands` and the same inputs and outputs.
- `"cache": false` for anything with a side effect (deploy, publish, a database migration), because a replay skips it.
- A step other targets need first goes into their `dependsOn` (`"build": { "dependsOn": ["icons"] }`), so nobody has to remember to run it.
- Prefer `nx:run-commands` and inferred targets to an old dedicated executor: recent Nx majors removed or deprecated several, so check `npx nx show project <name>` before copying one from an old guide.
- Prove it like any cache change: run the target twice, the second run comes from cache, then edit one input and it runs again.

Offer it when a script runs more than once a day or other targets wait on it. Cost: one block per script, and inputs that miss a file give a stale result.

## Lint and format

- **Lint:** `@nx/eslint` infers a cacheable `lint` target per project. `@nx/oxlint` (experimental, Oxlint 1.70+) runs next to ESLint and takes the first free target name (`lint`, else `oxlint`); keep ESLint for rules Oxlint cannot parse (JSON, HTML, Angular templates) and for `@nx/enforce-module-boundaries`.
- **Format:** `npx nx format:check` and `npx nx format:write` use Oxfmt when its config exists at the root, otherwise Prettier. Oxfmt is pre-1.0; switching formatters reformats the whole repo, so it is its own PR.
- Run lint through Nx so it is cached and affected-only; format per file in the editor hook.

## Verification commands

| Purpose | Command |
| --- | --- |
| Lint, typecheck and build what the change reaches | `npx nx affected -t lint typecheck build` |
| Tests the change reaches | `npx nx affected -t test` |
| Why a task was or was not picked | `npx nx affected -t build --explain` |
| Full check before a large delivery (`commands.fullCheck`, one item: `{ "name": "all", "run": "npx nx run-many -t lint typecheck test build" }`) | `npx nx run-many -t lint typecheck test build` |
| Synced config is up to date | `npx nx sync:check` |
| Formatting | `npx nx format:check` |
| One project's resolved targets, inputs, outputs | `npx nx show project <name>` |

Whoever runs `fullCheck` runs every item and reports each by its `name`. The config's `projects` list mirrors the workspace: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/nx-projects.mjs"` prints it from `nx show projects`, and `--write` merges it into the config, keeping each project's own `stackSkills`, `commands` and `sizing`. Drop `typecheck` when no project has that target (`npx nx show project <name>` lists a project's targets). Use the package manager's runner (`pnpm nx`, `yarn nx`) when the project does.

## Official MCP server

Nx ships an MCP server. Which way to add it depends on the Nx version:

- **Nx 24.2 or newer:** prefer the Nx Claude Code plugin that `configure-ai-agents` turns on (below). The plugin bundles the MCP server, so adding `claude mcp add nx-mcp` as well runs it twice.
- **Nx 21.4 to 24.1:** `claude mcp add nx-mcp npx nx mcp`. Older workspaces use `npx nx-mcp@latest`.

 By default (`--minimal`) it exposes `nx_docs`, running-task details and output, `nx_visualize_graph` (needs an IDE with Nx Console), and Nx Cloud tools (`ci_information`, `ci_task_output`, `update_self_healing_fix`) that need a connected workspace. `--no-minimal` adds workspace, project and generator tools; Nx moved most of those into agent skills in 2026. The server itself is free; the Nx Cloud tools need an Nx Cloud plan.

`npx nx configure-ai-agents --agents claude --no-interactive` (check what is out of date with `--check=all`). What it writes changed in 24.1 and 24.2:

- Since 24.1 it no longer writes the Nx guidelines block into agent files. The migration `24-1-0-remove-nx-rules-from-agent-files` removes that block from `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`.
- Since 24.2.0 (migration `24-2-0-update-ai-agents-to-plugins`) it adds the `nx-plugins` marketplace (`nrwl/nx-ai-agents-config`, by URL `https://raw.githubusercontent.com/nrwl/nx-ai-agents-config/main/plugins/.claude-plugin/marketplace.json`) and enables `nx@nx-plugins` in `.claude/settings.json` `enabledPlugins`, plus `nx-cloud@nx-plugins` when the workspace is connected to Nx Cloud. It turns off the old `nx@nx-claude-plugins` and installs the plugins for the user.
- It adds the sandbox socket roots `/tmp/.nx` and `~/.nx`, and adds `.nx/polygraph`, `.claude/worktrees` and `.claude/settings.local.json` to `.gitignore`. The `.claude/worktrees` line is harmless here and even helps: when this plugin's `worktree.dir` is inside `.claude/worktrees`, those worktrees stay out of git status.
- Only `claude`, `codex` and `opencode` are configured; `cursor`, `copilot` and `gemini` only get a warning.

It touches `.claude/settings.json` and `.gitignore`, which setup also manages, so propose it as an option and review its diff before keeping it.

## Suggestions from real projects

Collected from a real Nx + Angular library workspace in December 2026 and kept only where they are not specific to it. Each is a suggestion: offer it with its cost, record in "This project" whether the person accepted or declined it, and skip the ones the project already follows.

- **A strict `production` named input.** `default` minus specs, stories, `*.md`, `README*`, `tsconfig.spec.json` and the lint config, and library builds reading `^production`, so a test or doc edit never rebuilds anything. Cost: a file the build does read but the input leaves out gives a stale cached build, so prove it with a warm run after a real source edit.
- **"The second run comes 100% from cache" as the acceptance test** for any target or input change, read from Nx's cache line. Never validate a cache fix with `--skip-nx-cache`, which only shows the task works without the cache. Cost: one extra run per config change.
- **The lockfile in the global inputs** (`{workspaceRoot}/pnpm-lock.yaml` or the project's lockfile in `sharedGlobals`). Cost: every dependency bump invalidates every task; worth it only when tools outside the project graph (a CLI, a codegen) change output with their version.
- **Generator defaults in `nx.json`** (`"generators": {"@nx/angular:component": {"style": "scss"}}` and the like), so generated files match the project without flags. Cost: none beyond agreeing on the defaults.
- **Lint inputs include the shared lint config** (root `eslint.config.*`, `.oxlintrc.json`), so a rule change reruns lint everywhere. Inferred `@nx/eslint` targets usually do; check with `npx nx show project <name>` and add it only to hand-written targets.
- **One `verify` target** with `"executor": "nx:noop"` and `dependsOn` on lint, typecheck, test, build and e2e, so the full check is one cached command (one `commands.fullCheck` item). Cost: one more target to keep in step when a target is added.
- **Check that a target exists before `run-many`**, because a run over a target no project has can finish without running anything and still exit 0: `npx nx show projects --with-target <target>` (confirmed in 24.2.1). Read a project's resolved targets as data with `npx nx show project <name> --json`.
- **Typecheck through Nx, not a bare `tsc`.** Running `tsc -p` on a library tsconfig that has `declaration` and no `noEmit` writes `.d.ts` and `.js` files next to the sources, which then leak into builds and diffs. Suggest the project's `typecheck` target, or the build when there is none. Cost: none.
- **Angular projects type-check their templates.** The inferred `typecheck` runs `tsc`, which never reads a template: give each Angular project a cached `nx:run-commands` target with `ngc -p <project>/tsconfig.lib.json --noEmit` (`working-in-angular`, references/type-checking.md). Cost: one target per Angular project.
- **No cache switches in everyday commands.** `NX_NO_CLOUD=true`, `--no-cloud`, `--skip-nx-cache`, `NX_SKIP_NX_CACHE` and `NX_DAEMON=false` are for a measured cold run, a machine with no token or a fallback pipeline, said in the report ([references/caching.md](references/caching.md), "Cache switches"). Cost: none.
- **CI runs the same targets, affected only:** `npx nx affected -t lint test build` after an install with a frozen lockfile. The pipeline itself belongs to `tuning-pipelines`.
- **Narrower runs while working:** `npx nx affected -t test --uncommitted` for only the working-tree changes, `--exclude <projects>`, `--nxBail` to stop at the first failure. Never guess a flag the docs do not list; `npx nx <command> --help` is the source.
- **A workspace with `@nx/gradle`** (a Java or Kotlin project beside the JavaScript ones) can make `npx nx show project`, `nx show projects` and the first `nx affected` hang for minutes while Gradle builds its model. For a quick read of the JavaScript projects, `NX_GRADLE_DISABLE=true NX_DAEMON=false npx nx show project <name>` answered at once in a real workspace (Nx 24.2.1, 2026-12-24); say so when a command seems stuck, and record it in "This project".
- **When the Nx MCP's `nx_docs` fails** (it answered HTTP 500 three times in a row in one session), read the page itself: most nx.dev pages also serve Markdown at the same address with `.md` at the end.
- **Upgrade through `nx migrate`, never `ng update`,** in an Nx workspace with Angular, because the migration also moves the Nx plugins and their config in step. An upgrade goes to the latest Nx (`npx nx migrate latest`, then `npx nx migrate --run-migrations`), not to the next minor: newer Nx is often what unlocks the framework's newer tooling (Nx 24.2 brought `@nx/angular:library` for Angular 22.3's library builder, and `@nx/storybook` support for Storybook 11).

## This project

<!-- setup: Nx version (npx nx report), package manager, plugins registered in nx.json -->
<!-- setup: two or three files that show the project's pattern, e.g. nx.json, one project.json, one eslint config with depConstraints -->
<!-- setup: the project's commands, as copied into .zero-friction/config.json commands -->
<!-- setup: deviations from the good practice above that the project actually follows (hand-written targets, no tags, daemon off, legacy affected) -->
<!-- setup: each decision record (ADR) about the workspace's tools or CI, linked by its file, so the why is one click away -->

## Examples

1. **"The build of `ui-kit` runs every time even with no changes."** → Run `npx nx show project ui-kit`, compare inputs and outputs, run the build twice and read the cache line. Acceptance: the cause is named (missing `cache: true`, an undeclared output, a non-deterministic input) with the config line that fixes it, and a second warm run reports the task as read from cache.
2. **"Run the checks for my change."** in a branch with edits in one library. Acceptance: the agent runs `npx nx affected -t lint typecheck build` and `npx nx affected -t test`, not `run-many` over the whole workspace, and reports which tasks ran and how many came from cache.
3. **"Add Nx to this pnpm monorepo."** Acceptance: the agent follows [references/adopting-nx.md](references/adopting-nx.md), proposes minimum vs guided `nx init` with the files each changes, runs nothing before the yes, and after setup shows a cold and a warm `npx nx run-many -t build` with the cache line.

## Maintenance

- 2026-12-30: [TypeScript plugin](https://nx.dev/docs/technologies/typescript/introduction) (Nx 24) read for the inferred `typecheck` command (`tsc --build --emitDeclarationOnly` in a solution setup, `tsc -p <tsconfig> --noEmit` otherwise); the cache-switch suggestion comes from real sessions that day.
- 2026-12-29: [references/self-healing-ci.md](references/self-healing-ci.md) added (Self-Healing in suggestion mode for one-commit branches, `nx-cloud apply-locally`, format check as a task, when the Atomizer does not pay off), read from nx.dev that day.
- Re-checked 2026-12-23 against the npm registry and the `nx` 24.2.1 package (`npm view nx time`: 24.1.0 on 2026-11-27, 24.1.1 on 2026-12-03, 24.2.0 and 24.2.1 on 2026-12-23; `configure-ai-agents` read from `src/ai/utils.js` and `migrations.json` of 24.2.1), [AI setup](https://nx.dev/docs/getting-started/ai-setup) (read 2026-12-23) and [Nx 24.1 release](https://nx.dev/blog/nx-24-1-release) (2026-12-10). Confirmed current on 2026-12-23: affected is task-based by default (`affected.legacy` false; `nx migrate` sets it true on upgraded workspaces), `affected.defaultBase` is deprecated and goes away in Nx 25, Conformance is free (MIT) since 24.1 as `@nx/conformance`, `@nx/oxlint` is experimental and needs Oxlint 1.70+, and `nx show projects --with-target` exists.
- Other sources (checked 2026-12-12): [Add to an existing project](https://nx.dev/docs/getting-started/start-with-existing-project), [Adding Nx to a monorepo](https://nx.dev/docs/kb/adding-to-monorepo), [Adding Nx to an existing project](https://nx.dev/docs/kb/adding-to-existing-project), [Inferred tasks](https://nx.dev/docs/concepts/inferred-tasks), [Inputs reference](https://nx.dev/docs/reference/inputs), [Configure inputs](https://nx.dev/docs/kb/configure-inputs), [nx.json reference](https://nx.dev/docs/reference/nx-json), [Affected](https://nx.dev/docs/features/ci-features/affected), [Nx commands](https://nx.dev/docs/reference/nx-commands), [Daemon](https://nx.dev/docs/reference/nx-daemon), [Profiling](https://nx.dev/docs/troubleshooting/performance-profiling), [Cache misses](https://nx.dev/docs/troubleshooting/troubleshoot-cache-misses), [Environment variables](https://nx.dev/docs/reference/environment-variables), [Module boundaries](https://nx.dev/docs/features/enforce-module-boundaries), [Generate code](https://nx.dev/docs/features/generate-code), [Sync generators](https://nx.dev/docs/concepts/sync-generators), [Code formatting](https://nx.dev/docs/reference/code-formatting), [Nx MCP](https://nx.dev/docs/reference/nx-mcp), [Sandbox sockets](https://nx.dev/docs/kb/nx-sandbox-unix-sockets), [Nx 24 release](https://nx.dev/blog/nx-24-release), [Nx 23.2 release](https://nx.dev/blog/nx-23-2-release).
- Known limits: the Nx commands reference page could not be read past `nx release`, so the sub-flags of `nx reset`, `nx report`, `nx run-many` (beyond `-t`/`-p`) are not confirmed on Nx 24. The test-runner argument pass-through after `--` depends on the plugin and was not confirmed per runner. Whether the Nx Claude Code plugin installs without `configure-ai-agents` was not confirmed.
- On a major or minor Nx upgrade, re-check: the affected default (task-based vs `affected.legacy`), cache location and `maxCacheSize`, `targetDefaults` precedence and the `cache` key rules, what `configure-ai-agents` writes and the MCP install command, plugin names (`@nx/oxlint`, formatter detection), and removed executors. Upgrade with `npx nx migrate latest` then `npx nx migrate --run-migrations`.
