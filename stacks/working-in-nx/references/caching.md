# Local cache tuning in Nx

## Contents

- [How a cache hit is decided](#how-a-cache-hit-is-decided)
- [Named inputs: default, production, sharedGlobals](#named-inputs-default-production-sharedglobals)
- [targetDefaults for the common targets](#targetdefaults-for-the-common-targets)
- [Input types beyond files](#input-types-beyond-files)
- [Outputs](#outputs)
- [Measuring before and after](#measuring-before-and-after)
- [Debugging a cache miss](#debugging-a-cache-miss)
- [Daemon, reset and sandboxes](#daemon-reset-and-sandboxes)
- [Bridge to CI](#bridge-to-ci)

Facts are from the Nx 24 docs, checked 2026-12-12; the Ultracache line in "Bridge to CI" re-checked 2026-12-23. Each change here is one small PR measured against the numbers from "Measuring before and after".

## How a cache hit is decided

Before running a cacheable task, Nx hashes its inputs: the project's files that match `inputs`, matching files of dependency projects (`^` inputs), the project configuration, relevant `tsconfig` `compilerOptions` and `paths`, external dependency versions, runtime values, and command arguments (Nx-only flags such as `--parallel` are left out of the hash). Same hash seen before → Nx restores the files listed in `outputs` and replays the terminal output.

So the two ways to get it wrong are:

- **Inputs too wide** → needless misses (a README edit rebuilds everything).
- **Inputs too narrow** → false hits (a stale build replayed after a real change). This is worse, because it is silent. The docs advise: start safe, then narrow inputs where the numbers show a clear gain.

A task is cached only when its target has `"cache": true` (set by the plugin, `targetDefaults` or the project). Since Nx 24, when both an executor key and a target-name key in `targetDefaults` match a target, `cache` is read from the executor key only.

## Named inputs: default, production, sharedGlobals

Define them once in `nx.json`; a project can override one by name in its own `namedInputs`.

```json
{
  "namedInputs": {
    "default": ["{projectRoot}/**/*", "sharedGlobals"],
    "production": [
      "default",
      "!{projectRoot}/jest.config.ts",
      "!{projectRoot}/**/?(*.)+(spec|test).ts"
    ],
    "sharedGlobals": [{ "runtime": "node --version" }]
  }
}
```

- `default`: everything in the project, used by tests and lint.
- `production`: what ships. Excluding specs, test config, stories (`!{projectRoot}/**/*.stories.*`) and docs means a test-only change replays the build from cache and reruns only the tests.
- `sharedGlobals`: workspace-wide inputs every task should see, such as the Node version or a root config file (`{workspaceRoot}/babel.config.json`).

Token rules: `{projectRoot}` and `{workspaceRoot}` are required prefixes for file and JSON inputs, `{workspaceRoot}` only at the start; `{projectName}` can appear inside a pattern; use `/` on every OS. `{projectRoot}/**/*` does not include nested projects.

## targetDefaults for the common targets

```json
{
  "targetDefaults": {
    "build": {
      "dependsOn": ["^build"],
      "cache": true,
      "inputs": ["production", "^production"],
      "outputs": ["{workspaceRoot}/dist/{projectRoot}"]
    },
    "test": { "cache": true, "inputs": ["default", "^production"] },
    "lint": { "cache": true, "inputs": ["default", "{workspaceRoot}/eslint.config.mjs"] }
  }
}
```

- `^production` on `test`: a dependency's spec change does not rerun this project's tests.
- `targetDefaults` inputs replace the plugin's inferred inputs; they are not merged. Before adding an `inputs` default for a target a plugin infers, compare with `npx nx show project <name>` and only override when the inferred set is wrong.
- Keys can be target names, globs over target names (`"e2e-ci--**/**"` for the default split names; with `ciTargetName: "test-e2e-ci"` the split targets are `test-e2e-ci--<file>`, so the glob is `"test-e2e-ci--**/**"`) or executors (`"@nx/js:tsc"`). The `"..."` token inside an array inserts the base array's items at that spot.

## Input types beyond files

| Input | Use it when | Example |
| --- | --- | --- |
| Exclusion | test or story files should not bust a build | `"!{projectRoot}/**/*.spec.ts"` |
| `^` dependency fileset | the task reads files of dependency projects | `"^{projectRoot}/**/*.ts"` |
| `json` with `fields` / `excludeFields` | only part of a config file matters | `{ "json": "{projectRoot}/package.json", "fields": ["dependencies"] }` |
| `env` | an env var changes the output | `{ "env": "API_URL" }` |
| `runtime` | a command's output changes the result | `{ "runtime": "node --version" }` |
| `externalDependencies` | a task runs a tool from `node_modules`; pin the hash to that package's version only | `{ "externalDependencies": ["jest"] }` |
| `dependentTasksOutputFiles` | the task reads outputs of its `dependsOn` tasks, such as `.d.ts` | `{ "dependentTasksOutputFiles": "**/*.d.ts", "transitive": true }` |
| `workingDirectory` | the absolute or relative path ends up in the output | `{ "workingDirectory": "relative" }` |

Keep `dependentTasksOutputFiles` globs narrow; a broad glob can produce false hits when the dependent tasks change.

Undeclared imports are a common cross-machine miss: a project imports a package it does not declare, so different machines resolve different versions. Declare it in the project's `package.json` (or the root one), or pin it with `overrides`/`resolutions`.

## Outputs

`outputs` lists what is restored on a hit, for example `"{workspaceRoot}/dist/{projectRoot}"` or `"{projectRoot}/.next"`. Plugins infer outputs from the tool's config (`vite.config.ts` and similar). A file the task writes but `outputs` misses is not restored, and if another task reads it, that task's inputs differ between a cold and a warm run, causing misses or wrong results downstream.

## Measuring before and after

Pick one command that matters (for example `npx nx run-many -t build` or `npx nx affected -t lint test build`) and record:

1. **Cold run:** `time npx nx run-many -t build --skip-nx-cache` (skips local and remote cache). `NX_SKIP_NX_CACHE=true` does the same through the environment.
2. **Warm run, no edits:** `time npx nx run-many -t build`. Read the line "Nx read the output from the cache instead of running the command for X out of Y tasks". Cache hit ratio = X / Y; with no edits it should be 100%.
3. **Warm run after a realistic edit** (one spec file, one source file in a leaf library): the number of tasks that ran should match what the edit can reach. `npx nx affected -t build --explain` shows why each task was selected.
4. **Profile** where time goes: `NX_PROFILE=profile.json npx nx run-many -t build`, then load `profile.json` in Chrome DevTools > Performance. Look for idle workers (raise `parallel`) or a long chain waiting on one task (split that project). `NX_PERF_LOGGING=true NX_DAEMON=false npx nx build <project>` shows time spent before tasks start, which is often plugin graph creation.
5. Write the numbers down (cold seconds, warm seconds, hit ratio, tasks run after the edit) before and after each config change; keep the change only if it is not worse.

`npx nx report` prints the Nx, plugin and OS versions; include it with the numbers so a later comparison is on the same setup. When Nx detects an AI agent it uses the `summary` output style (task counts and failure log paths only); pass `--outputStyle=static` when you need the full logs.

**The plugin's full check reports it per item.** `full-check.mjs` prints each `commands.fullCheck` item's time and Nx's summary lines ("Successfully ran target ...", the cache line above, how many tasks came from the local and the remote cache), also when it passes, in `--json` and in its stamp, so whether the cache helps on the full check is read from the run, not guessed. After a pass, an item `nx run-many -t <targets>` with no projects named runs as `nx affected -t <targets>` from the tree that passed (`fullCheckAffected: false` turns that off). Read 2026-12-30 in the `nx` 24.2.1 package (`dist/src/utils/command-line-utils.js`, the latest on npm that day): `--base` alone takes `base..HEAD` plus the uncommitted and untracked files, `--base` with `--head` takes only `base..head`, and the base is replaced by `git merge-base <base> <head>`, so a base off HEAD's history (a commit an amend replaced) widens the run to the whole branch; the plugin then passes two commit objects made for the two trees. The summary lines and the `[local cache]` and `[remote cache]` marks come from `tasks-runner/life-cycles/` of the same package.

## Debugging a cache miss

1. Is the target cacheable? `npx nx show project <name>` (add `--web` for the browser view) shows "Cacheable" and where `cache` came from.
2. Which inputs? The same view lists the resolved inputs; `npx nx build <name> --graph` shows the task graph with inputs per task; `npx nx graph --file=output.json` dumps each project's files.
3. Does the task write files outside `outputs`? Compare the folder after a cold run with what `outputs` lists.
4. Is something non-deterministic hashed (timestamps, generated files committed by the task, env vars that differ per shell)? Remove it from inputs or make it stable.
5. Different machines only: check undeclared dependency versions (above). With Nx Cloud, "Compare to similar tasks" on the run page highlights the differing hash inputs.

## Daemon, reset and sandboxes

- The daemon watches files and keeps the graph in memory. It is on by default locally and off by default in CI and containers. Turn it off with `"useDaemonProcess": false` in `nx.json` or `NX_DAEMON=false` (the env var wins). `npx nx daemon` prints its PID and log path. It stops after 3 hours idle.
- `npx nx reset` clears the local cache and workspace data and stops the daemon; the next run is cold, so measure after it, not across it. Remote cache entries are not touched.
- Cache location: `~/.nx/<id>/cache` by default (since Nx 23.2), shared by every checkout and worktree; change it with `cacheDirectory` or `NX_CACHE_DIRECTORY`. Size cap: `maxCacheSize` or `NX_MAX_CACHE_SIZE` (default 10% of the disk, at most 10 GB; least recently used entries go first).
- Claude Code sandbox: the sandbox blocks the Unix sockets Nx uses, which shows up as daemon or plugin-isolation errors. The fix is to allow the socket roots in `.claude/settings.json` under `sandbox`: `allowRead` and `allowWrite` `["/tmp/.nx", "~/.nx"]` and network `allowUnixSockets` `["/tmp/.nx", "~/.nx"]`. `nx configure-ai-agents` writes this, from a normal terminal. `NX_DAEMON=false` also works but makes every command build the graph cold.

## Bridge to CI

What the local setup gives CI, and nothing more here; the CI detail lives in the core skill `tuning-pipelines`:

- Correct `inputs`/`outputs` and `cache: true` are what a remote cache (Nx Cloud) shares; a false local hit becomes a false hit for the whole team.
- Local runs always hash from declared `inputs`, even when Ultracache is on, so local tuning stays worth doing. Ultracache (Nx 24.0.0+) records the files a task actually reads, but only on Nx Cloud Workers: CI machines you run yourself (manual distribution included) record nothing and only reuse what Workers recorded. Its settings (`NX_CLOUD_ULTRACACHE_MODE`, `ultracache.mode` per target) are a CI decision in `tuning-pipelines`. Sources: [remote cache](https://nx.dev/docs/features/ci-features/remote-cache.md) (undated), [Ultracache and Nx versions](https://nx.dev/docs/kb/ultracache-nx-versions) (2026-11-26), read 2026-12-23.
- `defaultBase` in `nx.json` is the local affected base; CI sets `NX_BASE`/`NX_HEAD` to the last successful main commit.
- Split e2e targets (Atomizer, `e2e-ci--*`) and self-healing CI (`nx fix-ci`, `nx-cloud apply-locally <fix-id>`) are configured from `tuning-pipelines`; applying a proposed fix on the agent's PR, and when the Atomizer does not pay off, are in `self-healing-ci.md`.

## Cache switches

`NX_NO_CLOUD=true` (or `--no-cloud`) leaves out the remote cache that CI filled, `--skip-nx-cache` or `NX_SKIP_NX_CACHE` skips the local and the remote cache, and `NX_DAEMON=false` makes every command build the project graph again. They belong to a cold run being measured, a machine with no Nx Cloud token, offline work, or a fallback pipeline that must not reach Nx Cloud, and the report says which. An instruction that suggests them for ordinary runs makes every session pay: one repository's skill line led sessions to type `NX_NO_CLOUD=true` 192 times in six days (2026-12-24 to 12-30). The plugin's PostToolUse hook names a repeated one once per session, and `scripts/checks/cache-flags.mjs` finds the instruction lines that ask for them.
