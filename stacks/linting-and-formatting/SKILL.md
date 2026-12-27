---
name: linting-and-formatting
description: Chooses, combines and migrates linters and formatters for JavaScript and TypeScript (Oxlint, Oxfmt, ESLint with typescript-eslint and angular-eslint, Prettier) and gives the exact per-file and changed-files commands the zero-friction hooks run. Use when the person asks which linter or formatter to use, says lint or format is slow, wants Oxlint in front of ESLint, eslint-plugin-oxlint, a move from ESLint or Prettier to Oxlint or Oxfmt, flat config, type-aware or typed linting, or needs commands.lintFile, commands.formatFile or commands.affectedChecks filled. Points to the language packs for Java and Dart. Not for CI time and cost (tuning-pipelines), workspace build caching and TypeScript build speed (speeding-up-builds), Nx lint targets and nx format (working-in-nx), Angular code and template conventions (working-in-angular), Spotless or dart format themselves (working-in-spring-boot, working-in-flutter), or stories (writing-stories).
---

# Linting and formatting

One formatter owns whitespace, one fast linter catches most mistakes, and a slower linter runs only for what nothing else covers. The hooks run these on every edit, so a second of startup per file is felt on every turn.

## Current good practice

Each item is a suggestion with its cost; setup records only the ones the person accepts, and the project's own choices win over this list.

- **One formatter, and the linter stays out of style.** Two tools that both touch whitespace fight over the same lines. With ESLint plus Prettier or Oxfmt, suggest `eslint-config-prettier` last and dropping `eslint-plugin-prettier`, because running the formatter inside the linter is slow and turns every style nit into a lint error (cost: one config change; style rules the team relied on move to formatter options or go). Oxlint ships no conflicting style rules by default.
- **Fast linter first, slow linter only for the rest.** Suggest `oxlint && eslint`, with `eslint-plugin-oxlint` as the last entry of `eslint.config.*` so ESLint switches off every rule Oxlint already ran, built with `oxlint.buildFromConfigFile('./.oxlintrc.json')` instead of the fixed preset so the two configs cannot drift (cost: a second config and a dependency pair; `oxlint` and `eslint-plugin-oxlint` are released together, so they move on the same version).
- **Oxfmt is a beta suggestion, never the default.** It is pre-1.0, so offer it as "beta: faster formatting, but output can still change between releases and a switch reformats the whole repo in its own PR". Keep Prettier when the team has no reason to move. Oxlint in front of ESLint is the safer first step and the one to recommend.
- **ESLint stays where only ESLint can parse.** Oxlint and its JS plugins do not parse Angular templates, JSON or custom file formats, and its type-aware rules come from its own backend, not from ESLint plugins. angular-eslint template rules and `@nx/dependency-checks` (it lints `package.json`) stay in ESLint. `@nx/enforce-module-boundaries` can run in Oxlint through `"jsPlugins": ["@nx/oxlint/boundaries-plugin"]`, marked experimental (cost: an alpha JS plugin API, and a task cycle with `dependsOn: ["^build"]` when the plugin itself is a workspace project); keeping it in ESLint is the safe default.
- **Type-aware rules where they pay.** `no-floating-promises` and `no-misused-promises` catch real bugs that syntax rules cannot. Suggest them with their cost: a TypeScript program build per run, in typescript-eslint through `parserOptions.projectService: true` plus a `*TypeChecked` preset, in Oxlint through `--type-aware` with `tsrs` (stable since 7.1, December 2026; Oxlint 1.92+ uses it when installed, about 3x faster than tsgolint with half the memory) or `oxlint-tsgolint` (stable since July 2026, still an option). Suggest running them on changed files at the end of a turn, not on every edit (see [hook commands](references/hook-commands.md)).
- **Warnings either fail or do not exist.** A warning nobody has to fix piles up until the output is ignored. Suggest failing CI and the hooks on warnings (`--deny-warnings`, `--max-warnings 0`) or setting each rule to error or off (cost: the current warnings are fixed or their rules turned off before the switch). When the project allows warnings, the hooks follow it.
- **A disable comment names the rule and says why.** Suggest `// eslint-disable-next-line no-console -- CLI output` over a bare `eslint-disable`, which hides future errors too (cost: a few words per exception).
- **Pin the formatter exactly.** Suggest `"prettier": "3.10.3"`, not `^3.10.3`, because formatter minors change output and a floating range reformats files in unrelated PRs (cost: formatter upgrades become deliberate PRs with their own reformat commit).
- **One root config.** Suggest nested configs only where a package really differs (a Node CLI next to a browser app), because each nested file is one more place a rule can silently change (cost: per-package differences live as overrides in the root file).
- **Biome is one tool for both jobs.** A project with `biome.json` or `biome.jsonc` formats and lints with Biome (2.6.12, 2026-12-22): keep it, and use the Biome row below. Moving between Biome and the Oxc or ESLint tools is a migration with the same costs as any switch (a reformat commit, rules that do not map one to one); Oxfmt reads a Biome config with `--migrate biome`.
- **ESLint 10 reads flat config only.** `.eslintrc*` was removed in v10 and ESLint 9 reached end of life on 2026-08-06. A project still on `.eslintrc` is a migration to suggest with its cost, not to start unasked.

## Choosing

| Situation | Suggested set | Main cost |
|---|---|---|
| ESLint with framework plugins (angular-eslint templates, `@nx/dependency-checks`) | keep ESLint, add Oxlint in front | two configs |
| ESLint with only core, typescript-eslint, import, jsx-a11y, unicorn, jest, vitest | Oxlint alone, type-aware on | unported rules, see `--details` |
| Greenfield TypeScript, no framework plugins | Oxlint + Oxfmt, or ESLint + Prettier if the team prefers that ecosystem | Oxfmt is pre-1.0 and Oxlint JS plugins are alpha; ESLint + Prettier is several times slower per file in the hook |
| Prettier with plugins Oxfmt does not cover | keep Prettier | slower format |

The full table, with rules lost, migration effort and speed per row, is in [references/choosing.md](references/choosing.md). Step-by-step migrations (Oxlint in front of ESLint, full move to Oxlint, `.eslintrc` to flat config, Prettier to Oxfmt, type-aware on) are in [references/migrating.md](references/migrating.md). Every switch is a suggestion with its cost; the pack does not migrate on its own.

## Fast builds (local)

- **Per-file hooks pay startup on every edit.** Measured here on one small file: Oxlint about 55 ms, Oxfmt about 120 ms, Prettier about 145 ms, ESLint with typescript-eslint (untyped) about 490 ms. `npx` adds roughly 250 ms to each; `./node_modules/.bin/<tool>` or the package manager's exec avoids part of it. Measure in the project with `time <command> <file>` before and after.
- **Oxlint is multi-threaded by default** (`--threads` to cap). ESLint lints in one thread unless `--concurrency auto`.
- **Caches:** `eslint --cache` (`.eslintcache`; it does not track cross-file dependencies, so type-aware results can be stale) and `prettier --cache` (default `node_modules/.cache/prettier/`; plugin versions are not cache keys, delete it after a plugin upgrade).
- **Find the slow rule before dropping one:** `TIMING=1 eslint <files>`, `oxlint --type-aware --debug timings`. Type-aware runs slow down most when the root `tsconfig.json` includes too much; suggest a scoped `include` and `"files": []` at a monorepo root (cost: references have to list each package).
- CI caching and affected-only lint in the pipeline belong to `tuning-pipelines`; Nx-cached lint targets to `working-in-nx`.

## Tests

Linters have no test runner of their own; tests come from the stack packs. What needs checking after a lint or format config change: the effective config for one file (`eslint --print-config <file>`, `oxlint --print-config`), then one full run, because the hooks only see edited files and a config change can break files nobody touched.

## Lint and format

How the tools combine in the zero-friction hooks: `formatFile` writes first, then `lintFile` checks the same file and blocks the edit on failure; `affectedChecks` runs once when the agent stops, on every changed file that still exists except Markdown and files under `.zero-friction/` and `.claude/`, so JSON, Java and other non-JS files are included. The flags below keep such a file from failing a check that has nothing to say about it. Each one was run on 2026-12-12 against oxlint 1.97, oxfmt 0.82, ESLint 10.17 and Prettier 3.10.2; not re-run on the versions current on 2026-12-23 (oxlint 1.99, oxfmt 0.84, Prettier 3.10.3).

| Set | `formatFile` (`**/*.{js,jsx,ts,tsx,mjs,cjs,json}`) | `lintFile` (same glob) |
|---|---|---|
| Oxlint + Oxfmt | `npx oxfmt --no-error-on-unmatched-pattern {file}` | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {file}` |
| Oxlint + ESLint + Prettier | `npx prettier --write --ignore-unknown {file}` | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {file} && npx eslint --no-warn-ignored --max-warnings 0 {file}` |
| ESLint + Prettier | `npx prettier --write --ignore-unknown {file}` | `npx eslint --no-warn-ignored --max-warnings 0 {file}` |
| Biome | `npx biome format --write --no-errors-on-unmatched --files-ignore-unknown=true {file}` | `npx biome lint --no-errors-on-unmatched --files-ignore-unknown=true --error-on-warnings {file}` |

With Biome, one call can do both: `npx biome check --write --no-errors-on-unmatched --files-ignore-unknown=true {file}` as `lintFile`, with `formatFile` empty, formats, sorts imports, applies safe fixes and fails on what is left (one process per edit instead of two). Biome also formats CSS, SCSS and other files, so widen the glob to what the project's `biome.json` covers. Run on 2026-12-27 against Biome 2.6.12: a `.java` or other unknown file exits 0; a path that does not exist exits 1 even with these flags (the hooks never pass one).

`affectedChecks` strings, the type-aware variant and why each flag is there: [references/hook-commands.md](references/hook-commands.md). Pre-commit hooks (lefthook, lint-staged) are optional; the zero-friction hooks already run on every edit, so suggest one only when people also commit without the agent (cost: a dependency and a step every person runs).

## Verification commands

| Purpose | Command |
|---|---|
| Format one file | `npx oxfmt {file}` / `npx prettier --write --ignore-unknown {file}` / `npx biome format --write {file}` |
| Lint one file | `npx oxlint --deny-warnings {file}` / `npx eslint --max-warnings 0 {file}` / `npx biome lint --error-on-warnings {file}` |
| Biome, whole repo (a `fullCheck` item) | `npx biome ci --error-on-warnings` (format, lint and import order, read-only) |
| Check changed files | see `affectedChecks` in [references/hook-commands.md](references/hook-commands.md) |
| Format check, whole repo | `npx oxfmt --check` / `npx prettier --check .` |
| Lint, whole repo (a `fullCheck` item, such as `{ "name": "lint", ... }`) | `npx oxlint --deny-warnings && npx eslint --max-warnings 0 .` |
| Type-aware lint plus type errors | `npx oxlint --type-aware --type-check` |

Setup copies only the row for the tools the project has, and prefers the project's own `package.json` scripts when they exist, so the hooks check what CI checks.

## Official MCP server

None of Oxc, ESLint, Prettier or Biome ships an official MCP server (not re-checked for Biome); the CLIs and their editor language servers (`oxlint --lsp`, the ESLint and Prettier extensions) are the integration.

## Other languages

| Language | Tools | Pack |
|---|---|---|
| Java | Spotless (format), Checkstyle | `working-in-spring-boot` |
| Dart | `dart format`, `dart analyze` | `working-in-flutter` |

## Suggestions from real projects

Collected from a real Nx + Angular library workspace in December 2026 and kept only where they are not specific to it. Each is a suggestion: offer it with its cost, record in "This project" whether the person accepted or declined it, and skip the ones the project already follows.

- **Enforce the reason on disable comments** with `@eslint-community/eslint-plugin-eslint-comments` and its `require-description` rule, and `@typescript-eslint/ban-ts-comment` set to `allow-with-description` for `@ts-expect-error`. Fix warnings instead of silencing them in bulk. Cost: one dependency, and existing bare disables get a reason or go.
- **Files outside every tsconfig** (config files, scripts) fail type-aware rules with `projectService`. Suggest `projectService: { allowDefaultProject: [...] }` for a few files, or a `tsconfig.eslint.json` that includes them for many. Cost: one more tsconfig to keep in step.
- **Per-project configs in a monorepo:** check with `npx eslint --print-config <file>` that the per-file hook command picks up the owning project's config, not only the root one. Cost: one check at setup.
- **Layer boundaries as a lint rule.** When the code has layers or packages that must not import each other, suggest enforcing it with a rule instead of review comments: `@nx/enforce-module-boundaries` with tags in an Nx workspace, otherwise `import/no-restricted-paths` (eslint-plugin-import or import-x) with zones. Cost: existing violations are fixed or listed as exceptions first.
- **Flat config order matters:** a later entry overrides an earlier one for the same files, so put the framework block (angular-eslint, React, Vue) where its rules should win, and confirm with `npx eslint --print-config <file>`. Cost: none.
- **`eslint-config-prettier` inside the shared preset,** so every project that extends it gets it, instead of each project adding it. Cost: none.

## This project

<!-- setup: two or three files that show the project's pattern, e.g. eslint.config.mjs, .oxlintrc.json, .prettierrc -->

<!-- setup: the project's commands (formatFile, lintFile, affectedChecks as written to .zero-friction/config.json, and the package.json scripts they mirror) -->

<!-- setup: deviations from the good practice above that the project actually follows, e.g. warnings allowed in CI, eslint-plugin-prettier kept, no type-aware rules -->

## Examples

1. **"Lint takes 40 seconds; can we speed it up?"** in an Angular project on ESLint with angular-eslint and typescript-eslint. Acceptance: the agent measures first (`TIMING=1`, run time), suggests Oxlint in front with `eslint-plugin-oxlint` via `buildFromConfigFile`, keeps ESLint for templates, names the cost (second config, a dependency) and changes nothing before the person's yes.
2. **Setup in a greenfield TypeScript package with `.oxlintrc.json` and `.oxfmtrc.json`.** Acceptance: `formatFile` and `lintFile` use the Oxlint + Oxfmt row with `--no-error-on-unmatched-pattern`; editing a `.json` file does not fail the lint hook.
3. **"Can we drop Prettier for Oxfmt?"** Acceptance: the agent lists the Prettier plugins in use and which Oxfmt covers, names the cost (one reformat commit, a pre-1.0 tool, an editor extension change) and waits for the yes; then runs `oxfmt --migrate prettier`, reformats in a commit of its own added to `.git-blame-ignore-revs`, and updates `formatFile` in the same PR.

## Maintenance

- Sources (checked 2026-12-12): [Oxlint](https://oxc.rs/docs/guide/usage/linter), [Oxlint config](https://oxc.rs/docs/guide/usage/linter/config.html), [Oxlint CLI](https://oxc.rs/docs/guide/usage/linter/cli.html), [JS plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.html), [Type-aware linting](https://oxc.rs/docs/guide/usage/linter/type-aware.html), [Type-aware stable](https://oxc.rs/blog/2026-07-22-type-aware-linting-stable), [tsrs preview](https://oxc.rs/blog/2026-11-17-faster-type-aware-linting-with-tsrs), [Migrate from ESLint](https://oxc.rs/docs/guide/usage/linter/migrate-from-eslint.html), [oxlint-migrate](https://github.com/oxc-project/oxlint-migrate), [eslint-plugin-oxlint](https://github.com/oxc-project/eslint-plugin-oxlint), [Oxfmt CLI](https://oxc.rs/docs/guide/usage/formatter/cli.html), [Oxfmt config](https://oxc.rs/docs/guide/usage/formatter/config.html), [Oxfmt beta](https://oxc.rs/blog/2026-02-24-oxfmt-beta) (old: February 2026, still the last stage announcement), [Migrate from Prettier to Oxfmt](https://oxc.rs/docs/guide/usage/formatter/migrate-from-prettier.html), [ESLint CLI](https://eslint.org/docs/latest/use/command-line-interface), [Migrate to ESLint 10](https://eslint.org/docs/next/use/migrate-to-10.0.0), [typescript-eslint typed linting](https://typescript-eslint.io/getting-started/typed-linting/), [Prettier CLI](https://prettier.io/docs/cli), [Prettier blog](https://prettier.io/blog).
- Re-checked 2026-12-23:
  - [tsrs 7.1](https://oxc.rs/blog/2026-12-18-tsrs-7-1.html) (2026-12-18): first stable release; Oxlint 1.92+ uses it automatically when installed; about 3x faster than tsgolint with half the memory (Linear's report in that post). `oxlint-tsgolint` (Go port, stable since July 2026) remains an option.
  - [Nx Oxlint](https://nx.dev/docs/technologies/oxlint/introduction) (read 2026-12-22): `@nx/enforce-module-boundaries` runs in Oxlint through `"jsPlugins": ["@nx/oxlint/boundaries-plugin"]`, experimental because it rides on the JS plugin API; a cycle error appears with `dependsOn: ["^build"]` when the plugin is a workspace project; `@nx/dependency-checks` still needs ESLint, since Oxlint does not lint JSON.
  - [Oxfmt](https://oxc.rs/docs/guide/usage/formatter): "about 96% of files match Prettier"; still beta; default `printWidth` 100; config `.oxfmtrc.json`, `.oxfmtrc.jsonc`, `oxfmt.config.ts` or `oxfmt.config.mts`; `--migrate` accepts `prettier` or `biome`.
  - npm registry: oxlint 1.99.0 and oxfmt 0.84.0 (2026-12-21); `@oxlint/migrate` and `eslint-plugin-oxlint` 1.99.0 (peer `oxlint ~1.99.0`); `@oxlint/migrate` has a new `--merge` flag; typescript-eslint 8.77.0 (TypeScript >=4.8.4 <6.1, no TypeScript 7); Prettier 3.10.3 (2026-12-14); ESLint 10.17.0 (2026-12-11); angular-eslint 22.9.0 (ESLint 9 and 10). Oxlint JS plugins are still alpha (no custom parsers, no type information). ESLint 9 reached end of life on 2026-08-06.
- Checked 2026-12-27: [Biome CLI](https://biomejs.dev/reference/cli/) and `biome check --help` of `@biomejs/biome` 2.6.12 (npm latest, 2026-12-22): `--write`, `--no-errors-on-unmatched`, `--files-ignore-unknown=<true|false>`, `--error-on-warnings`, `--changed`/`--since`, `--staged`; the Biome rows were run on a `.ts`, `.json`, `.md`, `.scss`, `.java` and a missing path.
- Known limits: timings above come from one machine and one file, measured on 2026-12-12 with the versions named there and not re-run since; Oxfmt has no published stable date; whether angular-eslint's TypeScript-only rules run as Oxlint JS plugins is not confirmed; the Nx boundaries plugin for Oxlint was read in the docs, not run here; the eslint-plugin-oxlint README was read from the npm package because its GitHub page was rate-limited; the lefthook and lint-staged snippets in the hook reference were not re-checked against their docs.
- On a major version, re-check: Oxlint config file names and the `options` keys (`typeAware`, `typeCheck`), the JS plugins stage, the tsgolint or tsrs install; ESLint config lookup and removed flags; Oxfmt's default `printWidth` (100, Prettier's is 80); and every hook command in [references/hook-commands.md](references/hook-commands.md) against a JSON, a deleted and a non-JS file.
