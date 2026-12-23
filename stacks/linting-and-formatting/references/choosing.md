# Choosing linters and formatters

## Contents

- [How to read the tables](#how-to-read-the-tables)
- [Linters by project situation](#linters-by-project-situation)
- [Formatters](#formatters)
- [What each tool is, in one paragraph](#what-each-tool-is-in-one-paragraph)
- [Questions that settle a tie](#questions-that-settle-a-tie)

## How to read the tables

Start from what the project has today, not from the fastest tool. A switch costs a migration PR, a reformat commit, editor setup for every person and CI changes; it pays back only when lint time or rule coverage is a real complaint. Offer the row with its cost and let the person decide (base rule 3).

"Rules lost" means checks the project runs today that the suggested set would not run. "Speed" is relative to the project's current setup; measure before and after with `time` on the full lint and on one file.

## Linters by project situation

| Situation | Suggested set | Rules lost | Migration effort | Speed |
|---|---|---|---|---|
| ESLint with plugins that parse more than JS/TS: angular-eslint templates, `@nx/dependency-checks` (lints `package.json`), local custom plugins | Keep ESLint. Add Oxlint in front (`oxlint && eslint`) and `eslint-plugin-oxlint` last in `eslint.config.*` | None | Low: one `.oxlintrc.json`, one dependency pair, one line in the ESLint config, one script | ESLint runs fewer rules; total drops by the share of rules Oxlint takes over. ESLint startup and its parsers remain |
| ESLint with only core, typescript-eslint (typed rules included), jsx-a11y, import, unicorn, jest or vitest | Oxlint alone, `--type-aware` with `oxlint-tsgolint` or `tsrs` | Rules Oxlint has not ported: list them with `npx @oxlint/migrate --details` | Medium: migrate config, replace disable comments (`--replace-eslint-comments`), CI and editor; type-aware needs a TypeScript 7 compatible tsconfig (no `baseUrl`) | Largest gain. Official type-aware benchmark: 12–18x over ESLint with typescript-eslint using tsgolint; tsrs 7.1 (stable, December 2026) about 3x more over tsgolint with half the memory (Linear's report) |
| ESLint with JS-only community plugins (regexp, sonarjs, stylistic, testing-library, playwright, storybook) | Oxlint with those plugins under `jsPlugins`, or Oxlint in front of ESLint that keeps them | With `jsPlugins`: rules that need type information or removed pre-v9 APIs | Medium; JS plugins are alpha, so keep ESLint as the fallback for a plugin that misbehaves | JS plugin rules run slower than native rules but avoid a second process |
| Greenfield TypeScript, no framework plugins | Oxlint + Oxfmt (or Oxlint + Prettier); ESLint + Prettier if the team prefers that ecosystem | Not applicable | Low | Oxlint is native and multi-threaded, about 55 ms per file in the hook; ESLint with typescript-eslint is about 490 ms per file |
| Still on `.eslintrc*` (ESLint 8 or 9) | Move to flat config first; then pick a row above | None if the conversion is clean | Medium: `@eslint/migrate-config`, then plugin config names | Same; this unblocks ESLint 10 and `@oxlint/migrate`, which reads flat config only |
| Nx workspace | Lint through Nx targets (`@nx/eslint`, experimental `@nx/oxlint`). `@nx/enforce-module-boundaries` can move to Oxlint with `"jsPlugins": ["@nx/oxlint/boundaries-plugin"]` (experimental); `@nx/dependency-checks` stays in ESLint | Depends on the row above | See `working-in-nx`; the boundaries plugin gives a task cycle with `dependsOn: ["^build"]` when it is a workspace project | Nx cache and affected runs dominate |

Why Oxlint in front instead of replacing ESLint in the framework rows: Oxlint JS plugins (alpha) do not support custom parsers (Angular templates), do not see type information, and Oxlint does not lint JSON, so angular-eslint template rules and `@nx/dependency-checks` can only run in ESLint today.

Oxlint or ESLint for greenfield:

| | Oxlint (+ Oxfmt) | ESLint (+ Prettier) |
|---|---|---|
| Rule names | ESLint and typescript-eslint names, so docs, disable comments and a later ESLint addition line up | the reference names |
| Rule count | about 890 built-in | core plus whatever plugins the project installs |
| Type-aware | typescript-eslint parity (about 60 of 62 type-aware rules) through tsrs (stable since 7.1) or tsgolint | typescript-eslint `*TypeChecked` presets with `projectService` |
| Plugins | ESLint-compatible JS plugins (alpha) | the full plugin ecosystem, custom parsers included |
| Per-file speed in the hook | about 55 ms lint, 120 ms format | about 490 ms lint (untyped), 145 ms format |
| Formatter maturity | Oxfmt pre-1.0 | Prettier stable |

## Formatters

| Situation | Suggested | Cost |
|---|---|---|
| Prettier with plugins Oxfmt does not cover (anything beyond Tailwind, Svelte, Astro, package.json sorting) | Keep Prettier | Slower per file; plugins pin you to Prettier |
| Prettier with no plugins or only those four | Prettier or Oxfmt | Oxfmt: one reformat commit (its docs say about 96% of files match Prettier), pre-1.0 beta tool, editor extension change |
| ESLint with stylistic rules or `eslint-plugin-prettier` | Move formatting to a formatter; keep `eslint-config-prettier` | One reformat commit; lint gets faster and quieter |
| Angular templates | Prettier (3.8 supports Angular 21.1 control flow) or Oxfmt (lists Angular) | Check one template file after a switch |

Oxfmt's default `printWidth` is 100, Prettier's is 80; `oxfmt --migrate prettier` writes 80 when the Prettier config had none, so output stays the same.

## What each tool is, in one paragraph

- **Oxlint** (1.99, 2026-12-21): Rust linter from the Oxc project. Config in `.oxlintrc.json`, `.oxlintrc.jsonc`, `oxlint.config.ts` or `oxlint.config.mts`. Built-in plugins cover ESLint core, TypeScript, React, Jest, Vitest, import, unicorn and jsx-a11y among others. The `correctness` category is on by default. Lints `.js .mjs .cjs .ts .mts .cts .jsx .tsx` and the script blocks of `.vue .svelte .astro`. Type-aware linting stable since July 2026; JS plugins still alpha.
- **Oxfmt** (0.84, 2026-12-21): Prettier-compatible Rust formatter from Oxc; still beta (announced February 2026), no stable date. Formats JS, TS, JSON, YAML, TOML, HTML, Angular, Vue, Svelte, CSS, SCSS, Less, Markdown, MDX, GraphQL and more. Sorts imports, Tailwind classes and `package.json` without plugins. Config `.oxfmtrc.json`, `.oxfmtrc.jsonc`, `oxfmt.config.ts` or `oxfmt.config.mts`; `--migrate prettier` or `--migrate biome` writes it; reads `.editorconfig`, `.gitignore` and `.prettierignore`.
- **ESLint** (10.17, 2026-12-11): the reference JavaScript linter and plugin ecosystem. Flat config only (`eslint.config.js|mjs|cjs|ts|mts|cts`), looked up from each linted file's directory upward. Needs Node 20.19+, 22.13+ or 24+.
- **typescript-eslint** (8.77): TypeScript parser and rules for ESLint. Supports TypeScript >=4.8.4 <6.1, not TypeScript 7. Typed rules need `projectService: true`; the program build costs seconds on large projects.
- **Prettier** (3.10.3, 2026-12-14): the reference formatter. Minors change output, which is why pinning it exactly is suggested.
- **angular-eslint** (22.9): ESLint plugins and template parser for Angular; works with ESLint 9 and 10.

Versions read from the npm registry on 2026-12-23. The per-file times in the tables were measured on 2026-12-12 against oxlint 1.97, oxfmt 0.82, ESLint 10.17 with typescript-eslint 8.75 and Prettier 3.10.2, and were not re-run.

## Questions that settle a tie

1. Does any rule the team relies on need a template parser or a local plugin? Then ESLint stays.
2. Is lint time a complaint today (hook delay, CI minutes)? If not, a migration has little to pay it back.
3. Does the team want the fastest hook and accept a pre-1.0 formatter and alpha JS plugins (Oxlint + Oxfmt), or the full ESLint and Prettier ecosystem at several times the per-file time?
4. Do Prettier plugins carry project rules (import order, Tailwind)? Oxfmt covers only some natively.
