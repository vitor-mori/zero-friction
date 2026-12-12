# Filling the config

## Contents

- [Fields](#fields)
- [Commands](#commands)
- [Stack skills](#stack-skills)
- [Checking the result](#checking-the-result)

Start from `${CLAUDE_PLUGIN_ROOT}/templates/config.json` and replace every value with what the project shows. The scripts merge the project file over the template, so a field left at the template value means the template's tools (Prettier, ESLint, tsc, Vitest), which may not exist here. Tool names below are examples, not defaults.

## Fields

| Field | Where the signal lives | Value |
|---|---|---|
| `projectType` | publish config in `package.json`, library build targets, `pom.xml` packaging | `library` or `app` (or what the project is, in one word) |
| `languages.specs`, `languages.release` | the language the person writes in (briefing item 4); the template leaves them empty so English is never kept by default | language code, such as `pt-BR` or `en` |
| `paths.*` | keep the template paths unless docs already live elsewhere and the person kept them | paths relative to the root |
| `deliveriesInGit` | briefing item 3 | `true` or `false` |
| `staleDeliveryDays` | template | keep 3 unless the person said otherwise |
| `sizing` | template | keep; EDD tunes it later |
| `gitHost.kind` | `git remote -v` | `github`, `gitlab`, `bitbucket` or `none` |
| `gitHost.mode` | briefing item 2 | `pr` or `branch-only` |
| `gitHost.baseBranch` | `git symbolic-ref refs/remotes/origin/HEAD` | branch name |
| `gitHost.connection` | briefing item 2 | the option chosen, such as `gh`, `glab`, `mcp:atlassian`, `rest` |
| `tracker.kind`, `tracker.connection` | briefing item 1 | such as `jira` and `mcp:atlassian`, or `none` and empty |
| `tracker.issuePattern` | keys in `git log --oneline -200` and branch names | a regular expression, such as `[A-Z][A-Z0-9]+-\\d+` |
| `stackSkills` | the stack skills generated | glob → list of skill names |
| `protectMainCheckout` | template | `false`; `true` only when the person wants implementers kept out of the main checkout |
| `worktree.install` | lockfile | the install command that uses the lockfile, such as `pnpm install --frozen-lockfile` |
| `worktree.portBase`, `portsPerSlot` | ports the dev servers use | keep the template unless they collide |
| `ui.storybookUrl` | Storybook config and its dev script | local URL, such as `http://localhost:6006` |
| `ui.playgrounds` | briefing item 6 | `[{ "name": "...", "url": "...", "start": "<command>", "covers": ["shell", "routes"] }]` |
| `ui.viewports` | template, or breakpoints in the styles | list of widths |
| `designSystem.source` | briefing item 7 | `figma`, `claude-artifact`, `storybook`, `tokens` or `none` |
| `designSystem.tokensFile`, `styleGlobs` | tokens file; where styles live | path; globs |
| `designSystem.sweep` | briefing item 7 | `none`, or frequency and where it runs |

Tokens and passwords go into the plugin's `userConfig`, which Claude Code keeps in its credential store, never into `config.json`, because the config is committed.

## Commands

Take each command from what the project already runs (its scripts, its CI file), so the hooks check the same things the pipeline checks.

| Key | Shape | Placeholder | Example |
|---|---|---|---|
| `formatFile` | glob → command | `{file}` | `{ "**/*.{ts,html,scss}": "pnpm prettier --write {file}" }` |
| `lintFile` | glob → command | `{file}` | `{ "**/*.ts": "pnpm eslint {file}", "**/*.java": "./mvnw -q spotless:check" }` |
| `affectedChecks` | list of commands | `{files}` (space separated) | `["pnpm nx affected -t lint typecheck"]` (Nx reads the changed files from git itself; its `--files` wants commas, so do not pass `{files}` to it) |
| `affectedTests` | one command | `{files}` | `pnpm vitest related --run {files}` |
| `fullCheck` | one command | none | `pnpm nx run-many -t test build` |

Leave a key empty (`{}`, `[]` or `""`) when the project has no such tool yet. An empty command is skipped by the hooks; a wrong one blocks every turn until `maxGateAttempts`.

## Stack skills

One skill per part of the stack that has its own rules: a UI framework, a backend language, the workspace tool, tests, stories. When the plugin has a pack for that part (`${CLAUDE_PLUGIN_ROOT}/stacks/<name>/`, found by `scripts/stacks/detect-stacks.mjs`), start from the pack: `scripts/stacks/install-stack-skills.mjs` copies it and prints the pack's default globs for `stackSkills`. Each one:

- has a gerund name (`writing-angular-components`, `working-in-nx`) and follows `authoring-skills`;
- says what the project actually does, with paths to two or three files that show it, so the implementer copies the project's pattern instead of a generic one;
- carries the good practice from step 2 only as suggestions with their cost, not as rules the code does not follow yet;
- for Nx or Angular, includes a short note on the official MCP server when it was installed.

Map each skill to the globs where it applies, for example `{ "libs/**/*.ts": ["writing-angular-components"], "**/*.spec.ts": ["writing-tests"] }`.

## Checking the result

- The file parses: `node -e "JSON.parse(require('fs').readFileSync('.zero-friction/config.json','utf8'))"`.
- Every command runs: `checking-health` runs each one on a sample file.
- Every name in `stackSkills` has a `.claude/skills/<name>/SKILL.md` with no `<!-- setup:` placeholder left, and no empty skill folder remains: `node "${CLAUDE_PLUGIN_ROOT}/scripts/stacks/check-stack-skills.mjs"` exits 0, and otherwise prints the exact command that fixes each pending skill.
