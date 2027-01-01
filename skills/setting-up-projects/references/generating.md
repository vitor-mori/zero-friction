# Generating the setup

Step 4 of `setting-up-projects` in detail: the config file, the stack skills and the project files setup writes after the briefing's yes.

## Contents

- [The config file](#the-config-file)
- [Commands](#commands)
- [Stack skills](#stack-skills)
- [Project hooks and gates](#project-hooks-and-gates)
- [Worktrees](#worktrees)

## The config file

`.zero-friction/config.json` starts from `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.json`, with the keys step 1 and the answers set and nothing else: a key equal to the template's value stays out, so a later template change still reaches the project ([config.md](config.md#layers)). `commands` is the exception (next section).

- Leave out every key whose answer went to the user file or equals the user value, so it is inherited: a key in the project file, even an empty string, hides the user's value. Write the user answers with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" set <key> <value> --user`, one call per key; it refuses project-only keys, and refuses a value the schema does not take. A key whose name holds dots or globs goes in brackets: `config.mjs set 'commands.lintFile["**/*.ts"]' 'pnpm eslint {file}' --project`.
- Copy `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.schema.json` next to it as `.zero-friction/config.schema.json`, so editors check the file through its `$schema` line.
- `projects`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs" --write` once the file exists. It reads Nx (through the workspace's own Nx, with each project's tags; with no Nx in `node_modules` it says to install the dependencies first), package.json or pnpm workspaces, Gradle includes, Maven modules, Cargo workspaces and `go.work`; it merges the list, keeps each project's own fields and reports projects the workspace no longer has.
- `generators`: from `node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs" --json`, one entry per generator the team uses, with `creates` globs for the files it makes, so the write hook points to it instead of a hand-written copy. Leave out generators of plugins nobody uses here.
- Tokens go into the plugin's options, never into this file ([tokens.md](tokens.md#tokens)).
- Failure reports (briefing item 21): `config.mjs set telemetry.enabled true --user` only when the person answered that item with a yes; any other answer, a yes to the whole briefing included, writes `false --user`, so no later setup asks again. The project file never gets `telemetry.enabled: true` (it is ignored there).

## Commands

The template holds no commands, so no stack's tools are assumed. Write every key of `commands` (`formatFile`, `lintFile`, `affectedChecks`, `affectedTests`, `fullCheck`, `changedLines`) into the project file, empty ones included (`{}`, `[]`, `""`), from what the project already runs: its scripts and its CI file, so the hooks check what the pipeline checks. Leave a command empty rather than guess, because the hooks skip empty commands but block on a wrong one. A JavaScript or TypeScript project (a `package.json`) starts from `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/commands-js.json` (Prettier, ESLint, tsc, Vitest, `npm test`), each command kept only when the project has that tool and changed to its package manager's runner. Shapes, placeholders and how several packs combine: [config.md](config.md#commands).

In an Angular project, the affected type check is one that reaches the templates: run `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/angular-typecheck.mjs"`, and where it says a project's `typecheck` target or an `affectedChecks` command misses them, propose its `ngc -p <build tsconfig> --noEmit` (`working-in-angular`, "Which check reaches the templates") in the briefing.

## Stack skills

One skill in `.claude/skills/<name>/` per stack part found (framework, backend language, workspace tool, lint and format, tests, stories). Never write under `.claude/skills/` with Write or Edit, and never `mkdir` there: Claude Code asks for approval before its own tools change `.claude/`, and with nobody to approve (`claude -p`, a scheduled run) the write fails and leaves an empty folder. Draft everything under `.zero-friction/stack-skills/` and let the script move it in one Bash call:

- `fill.json`: `{ "<pack name>": "<markdown>" }`, the body of each accepted pack's "## This project" section: the project's real pattern files and commands, the deviations, the suggestions the person adopted and the ones they declined (so agents stop offering those). Read the pack's section in `${CLAUDE_PLUGIN_ROOT}/stacks/<pack>/SKILL.md` to see what it asks for. The pack's good practice stays as suggestions with their cost, never as rules the code does not follow yet.
- `<name>/SKILL.md` for each part in `withoutSkill`, written in English from `${CLAUDE_PLUGIN_ROOT}/scripts/setup/templates/stack-skill.md` and the research: `paths` in the frontmatter, a Caveats section with a check per caveat, a line per dimension, the project's real conventions and files, and its eval cases (`skill-evals.mjs init <name>`) ([unlisted-stacks.md](unlisted-stacks.md#writing-the-skill)).
- Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/install-stack-skills.mjs" --skills <packs> --fill .zero-friction/stack-skills/fill.json --drafts .zero-friction/stack-skills` (drop `--drafts` when there is no from-scratch skill). It writes each skill next to its target and swaps it in, so a failure leaves no half-written folder; it points the packs' script commands at the committed shim (`node .zero-friction/bin/zf.mjs <folder>/<script>.mjs`, since `${CLAUDE_PLUGIN_ROOT}` is filled only inside the plugin's own skills) and writes the shim; it removes the drafts folder once all are in, prints a suggested `stackSkills` map, and exits 3 while a "This project" placeholder is still unfilled.

Map every skill in `stackSkills` (glob → skill names), narrowed to the project's folders, or in a project's own `stackSkills` when it holds only to that project, so `config.mjs for <file>` lists it and the `implementer` and `reviewer` load it. That includes a library's own rule or usage skills (its architecture skill, for example), because the reviewer applies only what `stackSkills` maps ([config.md](config.md#stack-skills)). Then `install-stack-skills.mjs --repath` holds each pack's `paths` to those folders, so in a mixed monorepo the Flutter pack does not load while someone edits the Java service.

## Project hooks and gates

Project hooks go in `.claude/settings.json` only when the briefing asked for one; the plugin's hooks already read the commands from the config. That file is committed and runs on every machine: name the program bare or run a node script under `${CLAUDE_PROJECT_DIR}`, never a `.cmd`, a `C:\` path or a path of this machine, and check with `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/hook-portability.mjs"` ([wsl.md](wsl.md#wsl)).

Read the existing decision records for steps they require before a change to some paths (an evaluation, a sign-off) and offer each as a `gates` entry (`name`, `paths`, `step`, `decision`), so `push.mjs` holds the push until `checks/gates.mjs done` records it.

Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/permission-conflicts.mjs"`: a permission rule that denies or asks for a command the flow runs (`Bash(node scripts/release/*)` against the changelog check) goes into the briefing's follow-up as a question with a narrower rule recommended, never edited without the yes.

## Worktrees

`.worktreeinclude` from `${CLAUDE_PLUGIN_ROOT}/scripts/setup/templates/worktreeinclude`, plus the ignored files step 1 found that a worktree needs to run (env files, local settings). Write the briefing's answer to item 17: `worktree.dir` in the user file when it is the person's own folder (`config.mjs set worktree.dir <folder> --user`), otherwise in the project file, and `worktree.install` in the project file. For a folder outside the repository, say in the report which parent folder each agent has to trust once.
