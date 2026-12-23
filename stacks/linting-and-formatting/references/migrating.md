# Migrating between linters and formatters

## Contents

- [Before any migration](#before-any-migration)
- [A. Oxlint in front of ESLint](#a-oxlint-in-front-of-eslint)
- [B. ESLint to Oxlint](#b-eslint-to-oxlint)
- [C. .eslintrc to flat config (ESLint 10)](#c-eslintrc-to-flat-config-eslint-10)
- [D. Prettier to Oxfmt](#d-prettier-to-oxfmt)
- [E. Type-aware linting in Oxlint](#e-type-aware-linting-in-oxlint)
- [After any migration](#after-any-migration)

Commands use `npx`; use the project's package manager (`pnpm`, `yarn`, `bun`) when it has one.

## Before any migration

1. Get the person's yes on the row from `choosing.md` with its cost. Suggest the migration as its own PR, separate from feature work (cost: one more review, but the reformat and config diff do not hide feature changes).
2. Record the baseline: full lint time, per-file time on one typical file, and the problem count from each tool's summary line (ESLint `✖ N problems`, Oxlint `Found N warnings and M errors`). The same three numbers after the migration are the proof it paid off.
3. Start from a clean lint: fix or note the current errors, so new ones from the migration are visible.

## A. Oxlint in front of ESLint

Nothing is lost; ESLint stops running the rules Oxlint already ran.

1. Install the pair on the same version: `npm i -D oxlint eslint-plugin-oxlint`.
2. Create `.oxlintrc.json`. To move as many rules as possible from the ESLint config: `npx @oxlint/migrate --js-plugins=false` (reads the flat config; `--details` lists what stayed behind). To fold the result into an `.oxlintrc.json` that already exists, add `--merge` (new in 1.99). For Oxlint's defaults only: `npx oxlint --init`.
3. Add the plugin as the last entry of `eslint.config.*`, built from the Oxlint config so the two cannot drift:
   ```js
   import oxlint from 'eslint-plugin-oxlint';
   export default [
     // ...existing entries
     ...(await oxlint.buildFromConfigFile('./.oxlintrc.json')),
   ];
   ```
4. Scripts: `"lint": "oxlint && eslint"`. Oxlint first, so the fast failure comes first.
5. Commands in `.zero-friction/config.json`: the "Oxlint + ESLint" rows of `hook-commands.md`.
6. Check: `npx eslint --print-config <file>` shows a rule Oxlint covers (for example `no-debugger`) as `0` / off, and `npx oxlint <file>` reports it.

## B. ESLint to Oxlint

1. The project has to be on flat config (C first, if not); `@oxlint/migrate` does not read `.eslintrc*`.
2. Preview: `npx @oxlint/migrate --details --output-file /tmp/oxlintrc.preview.json` (add `--type-aware` when typescript-eslint typed rules are on). The `--details` list is the "rules lost" for this project; show it to the person, because each entry is a decision (drop it, keep ESLint for it, or wait).
3. Migrate for real: `npx @oxlint/migrate --type-aware --replace-eslint-comments`. `--replace-eslint-comments` rewrites `eslint-disable` comments to Oxlint ones and reports those it cannot. `--with-nursery` adds rules still under development; leave it off unless a needed rule is only in nursery. Plugins move to `jsPlugins` by default (alpha); `--js-plugins=false` skips them.
4. Type-aware: install `tsrs` or `oxlint-tsgolint` (E).
5. Move `.eslintignore` entries to `ignorePatterns` in `.oxlintrc.json`.
6. Run `npx oxlint --deny-warnings` (with `--type-aware` if on) and compare the problem count with the baseline. A large drop means rules were lost; a large rise usually means a category was enabled that ESLint did not run.
7. Remove ESLint, its plugins and config, `eslint-config-prettier`; change scripts, CI and the editor extension (Oxc for VS Code and others); update the `commands` keys.

## C. .eslintrc to flat config (ESLint 10)

ESLint 10 removed `.eslintrc*` and ESLint 9 is past end of life (2026-08-06).

1. `npx @eslint/migrate-config .eslintrc.json` writes `eslint.config.mjs` (`--commonjs` for CJS; `--gitignore` when the CLI used `--ignore-path .gitignore`). It also moves `.eslintignore`. For `.eslintrc.js` it migrates only the evaluated result, so logic in the file is lost and has to be ported by hand.
2. Update plugins to versions that export flat configs (for TypeScript, the `typescript-eslint` package replaces the separate `@typescript-eslint/parser` and plugin); the converted file may still reference legacy preset names, which fail until replaced.
3. Upgrade: `npm i -D eslint@latest @eslint/js@latest`. Node must be 20.19+, 22.13+ or 24+, including the Node the editor uses.
4. Config lookup now starts at each linted file's directory; a monorepo that relied on the root config from the working directory may need `--config`.
5. Check: `npx eslint --print-config <file>` before and after for two typical files, and the same problem count as the baseline.

## D. Prettier to Oxfmt

1. Optional: update Prettier to the version the Oxfmt migration page names, so the diff in step 4 shows only Oxfmt differences.
2. `npm i -D oxfmt` then `npx oxfmt --migrate prettier` (`--migrate biome` from Biome). It writes `.oxfmtrc.json`, keeps `printWidth: 80` when Prettier had no value (Oxfmt's own default is 100), maps the Tailwind, Svelte, Astro and package.json plugin options to built-ins, and warns about every other plugin. YAML, JSON5 and TOML Prettier configs are not read; JS configs migrate as static values.
3. Move `.prettierignore` entries to `ignorePatterns`.
4. `npx oxfmt` on the whole repo, in a commit of its own; review a sample of the diff with the person. Add the commit hash to `.git-blame-ignore-revs`.
5. Scripts: `"format": "oxfmt"`, `"format:check": "oxfmt --check"`; CI likewise. Remove `eslint-plugin-prettier`; keep `eslint-config-prettier` while ESLint stays.
6. Commands: Oxfmt rows of `hook-commands.md`. Editor: the Oxc extension in place of Prettier's.
7. Remove Prettier when nothing else uses it (some tools call it for generated code).

## E. Type-aware linting in Oxlint

1. Install one backend: `npm i -D tsrs` (Rust port of TypeScript 7.1, stable since 7.1 on 2026-12-18, about 3x faster than tsgolint with half the memory in Linear's report) or `npm i -D oxlint-tsgolint` (Go port of TypeScript 7.0, stable since July 2026, still an option). Oxlint 1.92+ uses `tsrs` automatically when it is installed. TypeScript itself is not needed.
2. The tsconfig has to follow TypeScript 7 rules: options deprecated in 6.0 or removed in 7.0 (such as `baseUrl`) fail. Fix those first, or keep type-aware off until the tsconfig is updated.
3. In a monorepo, install and build dependent packages so their `.d.ts` exist, and give the root tsconfig `"files": []` with references, so the program does not include the whole repo.
4. Turn on: `--type-aware` on the command line, or `"options": { "typeAware": true }` in the root config only. `--type-check` (or `typeCheck`) adds TypeScript errors for linted files; keep `tsc` for files Oxlint ignores.
5. Measure: `npx oxlint --type-aware --debug timings`; `no-floating-promises` and `unbound-method` are usually the most expensive. `OXC_LOG=debug` shows how many files the program loaded; an unexpected high count points to a tsconfig `include` that is too wide.
6. Put the type-aware run in `affectedChecks`, not in `lintFile` (`hook-commands.md`).

## After any migration

- The `commands` keys in `.zero-friction/config.json` change in the same PR, then `checking-health` runs each one.
- The three baseline numbers are measured again and written in the PR description.
- The project's stack skill ("This project" section of this pack) is updated with the new config files and commands.
- Editor settings in the repo (`.vscode/extensions.json`, `.vscode/settings.json`) point to the new tool, so people and agents format the same way.
