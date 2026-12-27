---
name: speeding-up-builds
description: Guides making local builds, tests and checks faster on any stack. Measures a cold and a warm run first, then proposes changes from cheapest to most expensive (run only what changed, cache by declared inputs and outputs, incremental compilation, a long-lived daemon, parallel work, splitting a bottleneck project), each with its cost, and measures again. Defers the tool-specific flags to the stack pack installed in the project (working-in-nx, working-in-angular, working-in-spring-boot, working-in-flutter, linting-and-formatting). Use when the person says a local build, test run, lint or the hooks are slow, asks why the cache misses, or wants the check commands in .zero-friction/config.json to run faster. Not for CI pipelines, remote cache or Nx Cloud (tuning-pipelines), choosing which commands go in the config (setting-up-projects), or proving the commands run at all (checking-health).
---

# Speeding up builds

Local speed decides how often agents and people run the checks, so a slow `affectedChecks` quietly turns into skipped checks. Treat it like `tuning-pipelines` does CI: numbers first, the cheapest change that moves the biggest number, then numbers again. The tool-specific flags live in the stack pack the project installed under `.claude/skills/`; this skill gives the method and the order.

## 1. Measure

For each command the person called slow (usually one in `commands`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` gives a file's project commands, `config.mjs get commands.fullCheck` the full check, a list of named items, each measured and reported by its `name`):

1. **Cold run:** clear only that tool's cache (the stack pack names the command, run through the workspace's own runner, e.g. `pnpm nx reset`, `./gradlew clean --no-build-cache`, `flutter clean`) and time it: `time <command>`.
2. **Warm run, no edits:** the same command again. A good setup replays almost everything; note what ran again.
3. **Warm run after a one-line edit** in a leaf file. This is the number agents feel on every turn.
4. Note where time goes when the tool can say it: a profile or build scan (`NX_PROFILE`, `--scan`, `--profile`, `flutter build --analyze-size`), the slowest tasks, and how many ran in parallel.

Write the three times in the reply as a small table before proposing anything. When a number cannot be measured (no permission to clear a shared cache, a run that needs a device), say so and measure what can be.

## 2. Propose, cheapest first

Offer each change with its cost and the time it should save; switch nothing on without the person's yes. Changes they already declined are recorded in the stack skill's "This project" section; do not offer them again unless the person brings them up.

1. **Run only what changed.** Point the hooks at affected or related commands (`commands.affectedChecks`, `commands.affectedTests` with `{files}`) and keep the full run for the items of `commands.fullCheck`. Cost: nothing, if the tool computes "affected" correctly.
2. **Cache by inputs and outputs.** Declare what each task reads and writes so a warm run replays it; exclude tests, stories and docs from build inputs. Cost: an hour of config, and a wrong input means a stale result, so verify with a warm run.
3. **Incremental work.** Incremental compilers, build caches and configuration caches (TypeScript `incremental`, the Angular CLI cache, Gradle build and configuration cache, Maven build cache extension). Cost: disk space; some plugins are incompatible and need a check run.
4. **Keep the tool warm.** A daemon (Nx daemon, Gradle daemon, mvnd) or watch mode keeps the graph or JVM in memory. Cost: memory; a stale daemon needs a restart.
5. **Parallel work.** Raise the worker count only after the profile shows idle workers. Cost: memory and noisier logs.
6. **Split the bottleneck.** When one project or module holds most of the time and everything waits on it, splitting it helps more than any flag. Cost: a refactor; it is its own delivery.
7. **Faster tools.** A faster linter or formatter in front of the existing one (see `linting-and-formatting`), a newer builder. Cost: migration effort and rules or plugins lost.

Cheap wins seen in real projects, offered the same way with their cost: TypeScript `incremental` (cost: a `.tsbuildinfo` to keep out of git), `skipLibCheck` (cost: type errors inside dependencies' `.d.ts` are no longer reported), `isolatedModules` (cost: `const enum` across files and type re-exports without `export type` stop compiling), asset globs with `ignore` so copying assets skips what the app does not ship, and `NODE_OPTIONS=--max-old-space-size=8192` only when a build actually runs out of memory (cost: it hides a leak or an oversized bundle, so look at why first).

CI-side speed (remote cache, distribution, Atomizer, Ultracache, self-healing) is `tuning-pipelines`; mention it only as the next step when local work is already fast.

## 3. Apply one change at a time

Apply the accepted change, rerun the three measurements and keep the change only when the numbers moved. Record what was adopted, with the before and after times, in the matching stack skill's "This project" section, and update `commands` in the config when a command changed. Each change that touches shared config is its own small delivery so it can be reverted alone.

## How to verify

- The table of cold, warm and warm-after-edit times exists before and after each change.
- A warm run with no edits replays or skips the task whose cache was tuned.
- `checking-health` still passes: every command in the config runs on a sample file.

## Examples

1. **"The hook takes 40 seconds after every edit."** Acceptance: the agent times `commands.affectedChecks` cold, warm and after a one-line edit, names the step that dominates, and proposes the cheapest change first with its cost, without changing the config before the yes.
2. **"Why does `nx build ui` never come from cache?"** Acceptance: the agent defers to `working-in-nx` for the cache-miss steps, shows the input that changes between runs, and proves the fix with a second warm run.
3. **"Gradle is slow locally."** Acceptance: the agent measures with `--scan` or `--profile`, proposes the build cache and configuration cache from `working-in-spring-boot` with their compatibility cost, and keeps each one only if the numbers improve.

## Maintenance

- The flags named here are examples for measuring and the common cheap wins; the full set for each tool, and its versions, live in the stack packs under `stacks/` and their sources, which win when they differ. Re-check a pack when its tool has a major release.
- Re-checked 2026-12-23 with the Nx (24.2.1) and Angular (22.3) packs: the order of steps still matches them; nothing here changed.
- If a stack has no pack yet, measure and propose with the same order, and suggest a new pack through `improving-friction`.
