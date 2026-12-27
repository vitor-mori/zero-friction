# Hook commands

## Contents

- [How the hooks call the tools](#how-the-hooks-call-the-tools)
- [Per-file commands](#per-file-commands)
- [affectedChecks](#affectedchecks)
- [Type-aware lint at stop time](#type-aware-lint-at-stop-time)
- [Why each flag is there](#why-each-flag-is-there)
- [Checking a command before it goes into the config](#checking-a-command-before-it-goes-into-the-config)
- [Optional pre-commit](#optional-pre-commit)

## How the hooks call the tools

- `commands.formatFile` and `commands.lintFile` are maps of glob → command. After each Edit or Write, the `lint-file` hook runs every matching `formatFile` command, then every matching `lintFile` command, with `{file}` replaced by the quoted path relative to the project root. A failing format or lint command blocks the edit and shows the last 2000 characters of output, so a format command needs the same care for files it has nothing to say about. All commands for one edit share about 110 seconds; one that would start with less than 3 seconds left is skipped and named in a note.
- `commands.affectedChecks` is a list of commands. When the agent stops, the `exit-gate` hook replaces `{files}` with every changed file that still exists: committed since the branch left `gitHost.baseBranch` (`main` when unset; `HEAD` when that branch is not found), staged, unstaged and untracked, each quoted, separated by spaces. It leaves out deleted files, Markdown and files under `.zero-friction/` and `.claude/`; JSON, YAML, Java and any other file that changed stay in. In a monorepo each file runs its own project's `affectedChecks`. A failing command blocks the stop, up to `maxGateAttempts`.

So a lint command has to pass on files it has nothing to say about, and its output should be short, because only the tail reaches the agent. The hooks no longer pass a deleted path, but the same command run by hand or from another script can get one, so the flags below keep that case passing too.

## Per-file commands

Default glob for every row: `**/*.{js,jsx,ts,tsx,mjs,cjs,json}`. Add `mts,cts` when the project has them.

| Set | formatFile | lintFile |
|---|---|---|
| Oxlint + Oxfmt | `npx oxfmt --no-error-on-unmatched-pattern {file}` | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {file}` |
| Oxlint + Prettier | `npx prettier --write --ignore-unknown {file}` | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {file}` |
| Oxlint + ESLint + Prettier or Oxfmt | Prettier or Oxfmt row above | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {file} && npx eslint --no-warn-ignored --max-warnings 0 {file}` |
| ESLint + Prettier | `npx prettier --write --ignore-unknown {file}` | `npx eslint --no-warn-ignored --max-warnings 0 {file}` |
| Biome | `npx biome format --write --no-errors-on-unmatched --files-ignore-unknown=true {file}`, or empty when `lintFile` is `biome check --write` | `npx biome lint --no-errors-on-unmatched --files-ignore-unknown=true --error-on-warnings {file}`, or `npx biome check --write --no-errors-on-unmatched --files-ignore-unknown=true {file}` for both in one call |

Notes:

- With typed linting in `eslint.config.*`, the ESLint per-file command builds a TypeScript program on every edit (seconds in a large project). Either accept it, or keep the per-file run untyped with a second config (`eslint -c eslint.fast.config.mjs`) and run typed lint only in `affectedChecks`.
- Replace `--deny-warnings` / `--max-warnings 0` with nothing when CI allows warnings; the hook should not be stricter than the pipeline.
- `npx` costs about 250 ms per call. When the per-file hook feels slow, use `./node_modules/.bin/<tool>` (or `pnpm exec`, `yarn`) and measure with `time`.

## affectedChecks

| Tool | Command |
|---|---|
| Oxlint | `npx oxlint --no-error-on-unmatched-pattern --deny-warnings {files}` |
| ESLint | `npx eslint --no-warn-ignored --no-error-on-unmatched-pattern --max-warnings 0 {files}` |
| Oxfmt check | `npx oxfmt --check --no-error-on-unmatched-pattern {files}` |
| Prettier check | `npx prettier --check --ignore-unknown --no-error-on-unmatched-pattern {files}` |
| Biome (format, lint and import order, read-only) | `npx biome check --no-errors-on-unmatched --files-ignore-unknown=true --error-on-warnings {files}` (run on 2026-12-27 with Biome 2.6.12 on `.ts`, `.json`, `.scss` and `.java` together: exit 0) |

The format checks are cheap but mostly redundant with `formatFile`; suggest them when files also change through Bash commands (code generators, `sed`) that the edit hook does not see.

In an Nx workspace, linting through Nx lets results come from the Nx cache; the command shape is in `working-in-nx`.

## Type-aware lint at stop time

Type-aware rules need the whole TypeScript program, so they cost seconds even for one file. Running them once per stop on the changed files keeps the per-edit hook fast:

| Tool | affectedChecks entry |
|---|---|
| Oxlint (tsgolint or tsrs installed) | `npx oxlint --type-aware --no-error-on-unmatched-pattern --deny-warnings {files}` |
| Oxlint with type errors too | `npx oxlint --type-aware --type-check --no-error-on-unmatched-pattern --deny-warnings {files}` |
| ESLint with typed config | the ESLint row above, with `projectService` in the config |

`--type-check` reports TypeScript errors only in the files Oxlint lints; keep a `tsc --noEmit` (or `tsc -b`) entry when other files can break the build.

## Why each flag is there

| Flag | Without it |
|---|---|
| Oxlint `--no-error-on-unmatched-pattern` | a `.json`, `.md` or deleted path alone prints "No files found to lint" and exits 1 |
| Oxfmt `--no-error-on-unmatched-pattern` | a path Oxfmt does not format alone exits 2 ("Expected at least one target file"); mixed with supported files it is skipped silently |
| ESLint `--no-warn-ignored` | a file with no matching config block (JSON without `@eslint/json`) prints a warning, which `--max-warnings 0` turns into a failure |
| ESLint `--no-error-on-unmatched-pattern` | a deleted file stops ESLint with "No files matching the pattern", exit 2 |
| Prettier `--ignore-unknown` | an unsupported extension is an error |
| Biome `--files-ignore-unknown=true` | a file type Biome does not handle (`.java`) is a diagnostic |
| Biome `--no-errors-on-unmatched` | a run where every path is ignored or unknown exits with an error; a path that does not exist still exits 1 |

Each row was run on 2026-12-12 against oxlint 1.97.0, oxfmt 0.82.0, ESLint 10.17.0 with typescript-eslint 8.75.0 and Prettier 3.10.2. Not re-run on the versions current on 2026-12-23 (oxlint 1.99.0, oxfmt 0.84.0, typescript-eslint 8.77.0, Prettier 3.10.3); re-run the four-path check below after an upgrade.

## Checking a command before it goes into the config

Run each command by hand from the project root on four paths: a clean source file (exit 0), a file with a known error (non-zero, short output), a `.json` or `.md` file (exit 0), and a path that does not exist (exit 0 for `affectedChecks`). `checking-health` repeats the first check for every configured command.

## Optional pre-commit

The zero-friction hooks already format and lint on every agent edit. Suggest a pre-commit hook only when people also commit by hand and CI is slow to report:

- lefthook (`lefthook.yml`, runs commands in parallel, uses `{staged_files}`): `npx oxlint --no-error-on-unmatched-pattern {staged_files}`.
- lint-staged (`package.json` or `.lintstagedrc`, glob → command, files appended): `"*.{js,ts,tsx}": ["oxlint --no-error-on-unmatched-pattern", "oxfmt --no-error-on-unmatched-pattern"]`.

Either adds a dependency and a step every person runs; ask before adding one.
