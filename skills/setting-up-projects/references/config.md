# Filling the config

## Contents

- [Layers](#layers)
- [Fields](#fields)
- [Other keys](#other-keys)
- [Commands](#commands)
  - [Commands from several stack packs](#commands-from-several-stack-packs)
- [Projects](#projects)
  - [Rules by tag](#rules-by-tag)
- [Generators](#generators)
- [Orchestration](#orchestration)
- [Repeated code](#repeated-code)
- [Stack skills](#stack-skills)
- [Checking the result](#checking-the-result)

Start from `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.json` and replace every value with what the project shows. The template's commands are empty, so no stack's tools are assumed: write every `commands` key from what the project runs, and for a JavaScript or TypeScript project start from `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/commands-js.json`, keeping only the tools it has. Tool names below are examples, not defaults.

## Layers

The scripts read three files, lowest first, and a later one wins; objects merge key by key, lists and strings replace:

1. **Plugin defaults:** `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.json`. Without a project file, its commands are not used, so the hooks never run the template's example tools.
2. **The person's user file**, for every project on this machine: `ZF_CONFIG_HOME/config.json` when that variable is set, else `%APPDATA%\zero-friction\config.json` on Windows, else `$XDG_CONFIG_HOME/zero-friction/config.json` or `~/.config/zero-friction/config.json`. Write it with `config.mjs set <key> <value> --user`.
3. **The project file:** `.zero-friction/config.json`, committed, so the whole team reads it. Write it with `config.mjs set <key> <value> --project` or by editing it.

Team rules are read from the project file only, so one person's file never changes what the team's hooks run or check: `projects`, `commands`, `gates`, `stackSkills`, `tagRules`, `generators`, `paths`, `gitHost`, `tracker`, `designSystem`, `ui`, `mirror`, `worktree` and `docsKeptAsReference` (the list is `PROJECT_ONLY` in `scripts/lib/config.mjs`), and also `files`, `commits`, `reuse` and `evidence.visualChangeGlobs`. Any other key may come from a user file as the person's default, and the project file still overrides it; the keys meant for it are `languages`, the `evidence` formats and look, `evidence.ffmpeg`, `addons`, `evals` and the `issueUpdates` events and template (the briefing reference says which answers go where). `worktree.dir` and `worktree.portShift` are the `worktree` keys a user file may set, because they describe this machine: a folder on it (`~/worktrees/{repo}`) and a shift for its ports (each WSL distro its own, see the WSL section of SKILL.md); a `worktree.portShift` of 0 in the project file keeps the person's value. `deliveriesInGit` and `protectMainCheckout` decide what the team commits and where implementers run, so set them in the project file. `config.mjs validate` lists the keys a user file sets that are ignored and the keys no longer read (`setup`, the narration keys of `evidence.audio`), and `config.mjs get <key> --origin` shows which file gave a value.

## Fields

| Field | Where the signal lives | Value |
|---|---|---|
| `projects` | workspace tool (`workspace-projects.mjs`: Nx, package.json or pnpm workspaces, Gradle, Maven), publish config in `package.json`, library build targets, `pom.xml` packaging | list of `{ name, path, type }`, `type` `app`, `library`, `tool`, `e2e` or `docs`; see [Projects](#projects). An older `projectType` still works as one root project |
| `languages.specs`, `languages.release` | the language the person writes in (briefing item 4); the template leaves them empty so English is never kept by default | language code, such as `pt-BR` or `en` |
| `paths.*` | keep the template paths unless docs already live elsewhere and the person kept them | paths relative to the root |
| `paths.unchecked` | not asked; set only when a check reads one of the plugin's list (agent tooling such as `.claude/`, `.codex/`, `.gemini/`, `AGENTS.md`, `CLAUDE.md`, `.zero-friction/`) | globs of paths no check reads, added to that list; `!<glob>` takes one back for a project whose checks read it (`!.claude/skills/**`). A change only there needs no full check, evidence, manual test or records, except that the full-check items that read the whole repository (formatters: prettier, oxfmt, biome, dprint, markdownlint, any run with "format" or "fmt"; `eslint .` and a lint run that names no project) run again, alone |
| `paths.evidence` | briefing item 3 | empty by default: evidence goes to `.zero-friction/deliveries/<id>/evidence/`, the repo stays light and the tracker holds the evidence; a folder outside the deliveries folder only when the person wants evidence kept in the repo |
| `evidence` (viewports, themes, themeSwitch, imageFormat, crop, beforeAfter, video with its `video.format`, audio, maxUploadMB, attachTo, noteTemplate, visualChangeGlobs, mask) | defaults; only what the person asks to change | the defaults in `capturing-evidence`'s settings reference; `themes` gets `dark` when the project has a dark theme, and `themeSwitch` says how the page switches it when that is not `prefers-color-scheme` alone (a class or attribute on `html` or `body`, a Storybook theme global: read the stories' preview, decorators or theme service); `attachTo` follows briefing item 3; `audio.music` stays `none` unless the person asks for music (`synth` or a file the project may use); there is no narration |
| `files` (unitFolders, unitTests, exclude, maxLines) | defaults; `maxLines` from the project | `maxLines` only when a stack skill, `AGENTS.md` or the team's docs state a file size limit ("files under 400 lines") that no lint rule holds: the glob and the limit, so `new-units.mjs` and the exit gate hold it; `exclude` for generated or fixture folders the two unit checks should skip |
| `deliveriesInGit` | briefing item 3 | `true` or `false` |
| `deliveriesOnMerge` | briefing item 3, only with `deliveriesInGit: true` | `before-pr` (default: `delivering` untracks the folder before the PR) or `pipeline` (the PR carries it and the base branch's pipeline runs `.zero-friction/bin/strip-deliveries.mjs`: `deliveries-out-of-base.md`); project file only |
| `editor.command` | the person's editor, only when they name one other than VS Code | `cursor {path}`, `idea {path}`; empty: `code` (from WSL, VS Code's Remote - WSL window). In the user file (`config.mjs set editor.command "<editor> {path}" --user`), since it describes the machine; `open-editor.mjs` reads it |
| `browser.command` | the person's browser, only when they name one other than their default | `firefox {url}`; empty: the default browser (Windows' from WSL). In the user file; `open-page.mjs` reads it |
| `fullCheckBeforePush` | template | leave unset (`auto`): when this file lists `commands.fullCheck`, the push needs a full pass, except with a PR pipeline (`gitHost.kind` set, a CI file in the repository), where it needs only the affected checks of the branch's files and the full pass only when the change reaches workspace config, a lockfile, CI, build config, a deleted file or a project with no affected checks; the pipeline runs the rest. `true` when the person wants the full pass on every push, `false` when never |
| `fullCheckAffected` | template | leave unset: in an Nx workspace, after a pass, a `fullCheck` item `nx run-many -t <targets>` with no projects runs as `nx affected` from the tree that passed; `false` only when the person wants the whole workspace every time |
| `gates` | decision records | `[{ "name": "model-eval", "paths": ["libs/ai/guide/**"], "step": "run the model evaluation before changing what the model reads", "decision": "docs/adr/0038-model-eval.md" }]`: one per step a record requires, offered after reading the records |
| `staleDeliveryDays` | template | keep 3 unless the person said otherwise |
| `sizing` | template | keep the three global criteria (open decisions, a public API that breaks or only gains, blocks deliverable separately, projects affected); EDD tunes them later. A project with different risk overrides keys in its own `sizing` |
| `gitHost.kind` | `git remote -v` | `github`, `gitlab`, `bitbucket` or `none` |
| `gitHost.mode` | briefing item 2 | `pr` or `branch-only` |
| `gitHost.baseBranch` | `git symbolic-ref refs/remotes/origin/HEAD` | branch name |
| `gitHost.connection` | briefing item 2 | the option chosen, such as `gh`, `glab`, `mcp:atlassian`, `rest` |
| `gitHost.push` | a push script in the project (a `push` package script, `scripts/**/push*`) | empty: `push.mjs` runs `git push` after its checks; the project's own command, with `{branch}`, `{remoteBranch}` and `{force}`, only when the team pushes through it |
| `gitHost.stopSuperseded` | template | leave unset (`true`: once a newer push of a branch has its own pipeline run, `pr-pipeline.mjs` stops this repository's older runs of that branch, never on the base branch); `false` when the team wants every run to finish. `pr-pipeline.mjs --keep-older` leaves them for one call |
| `tracker.kind`, `tracker.connection` | briefing item 1 | such as `jira` and `mcp:atlassian`, or `none` and empty |
| `commits.*` | `commit-convention.mjs detect` and briefing item 2b | `convention` `conventional` or `none` (leave `auto` when the repository's own files decide); `scopes` `projects` in an Nx workspace that scopes by project, a `scopeList` for a fixed scope; `landing`, `breaking`, `changeLines`, `forbidFooters`, `command` and `check` only when the project differs from the defaults (squash, an exclamation mark plus footer, no list, no forbidden footer, `git commit`) |
| `commits.projectScopes` | briefing item 2b | `libraries` when a general scope sits in `scopeList` and a change specific to one published library should name it; `none` otherwise |
| `commits.changeLinesOrder`, `commits.changeLinesFirst` | the project's commit check or renderer, the last commits' bodies | `types` and `true` when the change lines always open the body in the order of the types; defaults otherwise |
| `changelog.tagPattern` | `git tag --sort=-creatordate | head` | the release tags as `git describe --match` takes them, `{project}` for a project's name: `{project}@*` with Nx Release independent versions, `v*` for one version; empty: the newest tag |
| `changelog.renderer` | briefing item 2b, when commits use change lines and Nx Release has no renderer of its own | the path `changelog-renderer.mjs install` copied the renderer to; wired with `--wire` after the yes |
| `changelog.source`, `changelog.tool`, `changelog.preview` | `commit-convention.mjs detect` | leave `auto` unless detection is wrong; `preview` is the tool's dry run, such as `npx nx release changelog --dry-run` |
| `issueUpdates.mode`, `issueUpdates.on` | briefing item 1b | `ask` with `implemented: ["comment"]` and `prOpened: ["link"]` by default; `auto` only on the person's word, in the project file; `off` when the team does not want the agent writing to issues. Status actions name the workflow's transitions as the tracker shows them (`status:In Progress`) |
| `issueUpdates.commentTemplate` | only when the team has a format for these comments | a markdown file with `{{summary}}`, `{{items}}`, `{{pr}}` and the other placeholders `updating-issues` lists |
| `tracker.url` | briefing item 1, Jira over REST | the site, such as `https://acme.atlassian.net`; needed to attach evidence files to Jira |
| `tracker.issuePattern` | keys in `git log --oneline -200` and branch names | a regular expression, such as `[A-Z][A-Z0-9]+-\\d+` |
| `stackSkills` | the stack skills generated | glob → list of skill names; per project, see [Projects](#projects) |
| `protectMainCheckout` | template | `false`; `true` only when the person wants implementers kept out of the main checkout |
| `worktree.install` | lockfile | the install command that uses the lockfile, such as `pnpm install --frozen-lockfile` |
| `worktree.branchPrefix` | existing local branches, team habit | empty (the branch is the worktree's name, such as `DEV-1234`); `worktree-` keeps Claude Code's own naming |
| `worktree.remotePrefix` | `git ls-remote --heads origin` (most branches named `feature/<key>`, for example) or the project's push script | the prefix the team's published branches carry, such as `feature/`; a worktree named after an issue then starts from its published branch |
| `worktree.base` | — | leave unset (`remote`: new branches start from the published branch or from the remote's default branch after a fetch); `head` only when the team branches from local work |
| `worktree.codegraph` | — | leave unset: each new worktree gets its codegraph index when the main checkout has one |
| `worktree.plugins` | — | leave unset: each new worktree installs again the plugins the main checkout has with project or local scope, since Claude Code records those per folder; `false` only when the team installs them by hand |
| `worktree.portBase`, `portsPerSlot` | ports the dev servers use | keep the template unless they collide; with the project's own port scheme (a base and a step per slot), the same base and step so both agree |
| `worktree.ports` | the servers the project runs side by side (Storybook, the app, an API, a mock server, an e2e target) | service → offset inside the slot's block, such as `{ "storybook": 0, "app": 1, "api": 2 }`; or, when each service has its own port family, `{ "base": 4200, "step": 1 }` (slot 3 gets 4203); leave unset for Storybook, app and e2e. URLs and commands then use `{port:<service>}` |
| `paths.frozen` | files a release freezes (a version's migration guide, a published snapshot) | globs of files that must not change once they exist, such as `skills/*/references/v*/**`; the write guard and `push.mjs` refuse changes, new files are fine |
| `mirror` | folders copied for other tools (`.agents/skills` read by Codex, `.claude/skills` by Claude Code) and the script that copies them | `[{ "from": ".agents/skills", "to": ".claude/skills" }]`; `mirror.mjs sync` makes the copy and `push.mjs` refuses a branch whose copy differs. Replace the project's own copy script with it when it does nothing else |
| `ui.storybookUrl` | Storybook config and its dev script | local URL, such as `http://localhost:{port}` (the `storybook` service of `worktree.ports`) |
| `ui.storybookStart` | the Storybook target (`nx run <project>:storybook`) or `package.json` script | the command `serve.mjs` runs from the root, passing the slot's port: `pnpm exec nx run ui:storybook --port {port}`. Empty: `serve.mjs` only checks whether it answers |
| `ui.playgrounds` | briefing item 6 | `[{ "name": "...", "url": "http://localhost:{port}/", "start": "<command with --port {port}>", "needs": ["api"], "env": {}, "covers": ["shell", "routes"] }]`; `{port}` is the slot's port of the service named like the playground (or `port`), else `app`, so each worktree opens its own server. A fixed port only works in the main checkout, and a `start` without `{port}` listens on the project's default port in every worktree. `needs` names the `ui.services` it calls; `env` sets variables for its start (`{port:<service>}` works there, such as an API URL); `ready` is a path or URL to poll, or a text its log prints, when the page answering is not enough |
| `ui.services` | what a playground or Storybook calls at run time: an API (its serve target, the profile or mock mode that runs it alone), a mock server | `[{ "name": "api", "start": "pnpm exec nx run api:serve", "port": "api", "url": "http://localhost:{port}/actuator/health", "env": { "SPRING_PROFILES_ACTIVE": "memory", "SERVER_PORT": "{port}" } }]`; `port` is the `worktree.ports` service (default: the one named like it), `url` answers once it is up (empty: the port taking connections is enough), `needs` lists other services it waits for. `serve.mjs` starts each before what needs it. Pass the port through the start's flag or the env the server reads (`SERVER_PORT` for Spring Boot, `PORT`), so worktrees do not share one |
| `ui.budgets` | briefing item 6, only when the team has performance targets | `{ "lighthouse": { "performance": 90 }, "network": { "maxTransferKb": 500 } }`; empty: no limit is checked |
| `ui.viewports` | template, or breakpoints in the styles | list of widths |
| `designSystem.sources` | briefing item 7; tokens file, Figma links, MCP config | list of `{ kind, url?, file?, role }`: `kind` `figma`, `claude-artifact`, `storybook` or `tokens`; `role` `design-reference` (where the design comes from) or `component-check` (where built components are checked, such as a public Storybook). Empty when there is none. The tokens comparison uses the first `tokens` entry's `file`. An older `source` with `tokensFile` still works |
| `designSystem.styleGlobs` | where styles live | globs |
| `designSystem.sweep` | briefing item 7 | `none`, or frequency and where it runs |
| `designSystem.componentPrefixes` | the tag prefix of the project's component library (`ui` in `ui-chip`) | leave unset when the prefix is shared by five or more components; list it when the library is smaller, for `checks/reinvented.mjs` |
| `designSystem.stylesHome` | the library or folder that holds the design system's foundations (tokens, mixins, utility classes) | that folder, such as `libs/prism`; empty: shared style files are named without a place to send them |
| `reuse.orgScopes` | the npm scopes and repository addresses of the organization's own packages (`@acme`, `bitbucket.org/acme`) in the manifests | the scopes found; empty when every dependency is outside |
| `reuse.requestSkill` | a project skill that drafts issues for the team's tracker | its name when the project has one; empty: issues are drafted in the reply. Either way an issue is filed only on the person's yes |

Tokens and passwords go into the plugin's options (`/plugin configure`), which Claude Code keeps in its credential store, never into `config.json`, because the config is committed. Only a REST connection needs one; [Tokens](../SKILL.md#tokens) says how to guide the person.

## Other keys

Keys the scripts read that setup usually leaves at their default. Each one's full description is in `${CLAUDE_PLUGIN_ROOT}/scripts/config/templates/config.schema.json`; set one only when the project or the person differs.

| Key | Value | When to set it |
|---|---|---|
| `worktree.dir` | folder for new worktrees: relative to the main checkout, absolute or starting with `~`; `{repo}` is the main checkout's folder name. Empty: `.claude/worktrees` | a folder outside the repository (`../worktrees/{repo}`) serves other agents and session pickers that hide dot folders; it may live in the user file, like `worktree.portShift` |
| `worktree.portShift` | number added to every port this machine computes (default 0) | set in the user file of each WSL distro that runs a project (0, 100, 200), since the distros share one network; leave 0 in the project file |
| `worktree.testPortOffset` | number added to each service port for the servers a test run starts (default 1000) | only when the test ports collide with something else |
| `projects[].decisions` | the library's own decision folder | a published library with decisions of its own; otherwise `paths.decisions` |
| `docsKeptAsReference` | docs formats the person kept as reference or left alone (`openspec`, `mattpocock`, `speckit`, `custom`) | written when the person declines migrating a docs format, so SessionStart and `checking-health` stop offering it |
| `designSystem.cssPrefix` | prefix of the CSS custom properties that hold tokens, such as `acme-` | when token variables carry a prefix the tokens file does not |
| `files.storiesFolder` | `true` (default): one story file beside a component, more go to `<component>/stories/<category>/` | `false` when the project keeps every story file beside the component |
| `files.componentStyles` | `true` (default): a new style file belongs to a component of the same name or to `designSystem.stylesHome` | `false` when the project keeps shared style files on purpose |
| `commits.issueKey`, `commits.issueFooter` | where the issue key goes (`footer`, `subject`, `scope`, `none`; default `footer`) and the footer token (default `Refs`) | from the last commits, when the team writes the key elsewhere or as `Closes` |
| `commits.maxHeader`, `commits.requireScope` | longest first line, 20 or more (default 100); whether a scope is required (default `false`) | from the project's commit check (commitlint `header-max-length`, `scope-empty`) |
| `commits.breakingType` | the type that marks a breaking change when `commits.breaking` is `type` (default `breaking`) | when the team marks breaks with a type of its own |
| `commits.language` | language of the subject and body; empty: `languages.release` | when commits use a language other than the release text |
| `evidence.jpegQuality` | 1 to 100, used with `imageFormat` `jpeg` (default 80) | only with JPEG evidence |
| `evidence.ffmpeg` | path of the ffmpeg to use; empty: `ZF_FFMPEG`, `FFMPEG_PATH`, the `ffmpeg-static` package, `PATH`, then the folders winget, Scoop and Homebrew link into | in the user file, when ffmpeg sits somewhere else on this machine |
| `addons.rtk` | `enabled` (default `false`), `mode` `auto`, `plugin-hook`, `global` or `off` | from briefing item 9; `global` changes every project on the machine |
| `addons.codegraph` | `enabled` (unset by default: setup installs nothing, a third-party installer, but an index the project already has is still used; `false` turns that off), `promptHook` (default `false`, until an eval shows a gain), `telemetry` (default `false`) | `enabled: true` when the person says yes to codegraph in the briefing |
| `addons.ffmpeg.enabled` | `auto` (default: only when the project records evidence videos), `true` or `false` | when videos are recorded on a machine without ffmpeg |
| `addons.mcp.enabled` | `true` (default): add the official MCP servers of the installed stack packs | `false` when the team adds MCP servers by hand |
| `addons.plugins` | `enabled` (default `true`): install the companion plugins with project scope; `skip`: the ones this project does not want | when the team declines a companion |
| `addons.cloud.install` | add-ons for Claude Code on the web: `rtk`, `codegraph`, `ffmpeg`, `plugins`. In the project file it is the team's suggestion and installs nothing by itself; each person opts in with `ZF_CLOUD_ADDONS=1` (or a comma list) in their cloud environment's variables, or with this key in their user file | when the team works in cloud sessions |
| `evals.pluginsOff`, `evals.coreRules` | plugins turned off in every arm of an eval run (default context-mode, the companion setup installs); whether the base rules are injected during runs (default `true`) | `pluginsOff` in the user file for the plugins on this machine that change answers or tool output (context-mode, for one); `coreRules: false` only to measure a skill alone |

## Commands

Take each command from what the project already runs (its scripts, its CI file), so the hooks check the same things the pipeline checks.

| Key | Shape | Placeholder | Example |
|---|---|---|---|
| `formatFile` | glob → command | `{file}` | `{ "**/*.{ts,html,scss}": "pnpm prettier --write {file}" }` |
| `lintFile` | glob → command | `{file}` | `{ "**/*.ts": "pnpm eslint {file}", "**/*.java": "./mvnw -q spotless:check" }` |
| `affectedChecks` | list of commands | `{files}` (space separated) | `["pnpm nx affected -t lint typecheck"]` (Nx reads the changed files from git itself; its `--files` wants commas, so do not pass `{files}` to it) |
| `affectedTests` | one command | `{files}` | `pnpm vitest related --run {files}`; Go `go test` on the packages of the changed files' folders, or `go test ./...` in a small module; pytest `uv run pytest {files}` when tests sit next to the code, `pytest --testmon` when installed, else the whole `pytest` run |
| `fullCheck` | list of `{ name, run }` | none | `[{ "name": "lint", "run": "pnpm lint" }, { "name": "test", "run": "pnpm test" }]`, or in Nx one item: `[{ "name": "all", "run": "pnpm nx run-many -t lint test build" }]`. Skills run every item and report each by `name`; an older string is one item named `full` |
| `changedLines` | list of `{ name, run, files? }` | `{files}` | `[{ "name": "restricted", "run": "pnpm eslint -c eslint.restricted.mjs -f unix {files}", "files": "libs/**/*.ts" }]`: rules the old code does not follow yet, held on the lines the work adds or changes (whitespace-only changes left out). Findings must print as `path:line` (eslint `-f unix`, tsc) or in the stylish layout. The Stop hook runs them after `affectedChecks` pass; `scripts/checks/changed-lines.mjs` runs them by hand or in a pipeline |

These apply to every project of the repository. A project's own `commands` overrides them key by key, with `formatFile` and `lintFile` globs relative to that project's `path`; the hooks run the commands of the edited file's project. Leave a key empty (`{}`, `[]` or `""`) when the project has no such tool yet. An empty command is skipped by the hooks; a wrong one blocks every turn until `maxGateAttempts`.

`affectedChecks` runs at the end of every turn that changed files (the Stop hook), so it holds only checks that take seconds: a type check, lint on `{files}`, related story or unit tests. A full build, a Storybook build or a whole test suite goes in `fullCheck`, which runs before a push.

### Commands from several stack packs

Each pack's table gives one command per key, and a project often has several packs (Angular, a workshop, linting). How they combine follows how the config is read:

- **`formatFile` and `lintFile`:** every glob that matches the edited file runs its command, so commands for different globs (`**/*.java` from Spring Boot, `**/*.{ts,html}` from Angular) sit side by side. Two packs that give the same glob a command become one entry that chains them with `&&` in the order they should run (`npx oxlint ... {file} && npx eslint ... {file}` in `lintFile`), because a map holds one command per glob. All `formatFile` commands run before any `lintFile` command.
- **`affectedChecks`:** a list, so each pack adds its items; the same command for several projects runs once with all their files.
- **`affectedTests`:** one string per project. Put each pack's command in the `commands` of the project it belongs to (the Flutter app gets `flutter test`, the Angular library its `ng test` or `nx test`), or in a `tagRules` entry for projects that share a tag. Chain two with `&&` only when both apply to the same project; in Nx, `npx nx affected -t test` usually replaces them all.
- **`fullCheck`:** a list of named items; keep one item per check, named after it, so the report says which one failed.

A project's own `commands` replaces the top-level value of that key whole (it does not merge with it), so a project that needs one more `lintFile` glob repeats the top-level globs it still wants.

## Projects

One entry per project in the repository; a single-project repository has one entry, `{ "name": "root", "path": ".", "type": "app" }`. `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/workspace-projects.mjs"` prints the list (`--from auto|nx|workspaces|gradle|maven`; auto tries them in that order); with `--write` it merges it into the config, keeps each project's own fields and reports projects the workspace no longer has (remove those only on the person's word). In Nx the entries carry the project's `tags`.

Each entry can override, for that project only:

- `stackSkills`: a list of skill names for every file of the project, or a glob map relative to its `path`;
- `commands`: any key of `commands`, replacing the top-level value;
- `sizing`: any of `small`, `medium`, `large`, replacing the global text.

```json
{ "name": "ui", "path": "libs/ui", "type": "library",
  "stackSkills": ["writing-angular-components"],
  "commands": { "affectedTests": "npx nx test ui" },
  "sizing": { "medium": "any change to an exported component" } }
```

`node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` shows what applies to a file after these overrides; use it to check the result.

### Rules by tag

When many projects share a rule, write it once in `tagRules`, keyed by tag, instead of copying it into each project. A project gets the rules of every tag it has; its own `stackSkills`, `commands` and `sizing` still win.

```json
"tagRules": {
  "type:ui": { "stackSkills": ["writing-angular-components", "writing-stories"], "sizing": { "medium": "any change to an exported component" } },
  "scope:payments": { "sizing": { "large": "any change to money handling" } }
}
```

## Generators

`generators` lists the generators the team uses, so agents run them instead of writing the same files by hand:

```json
"generators": [
  { "name": "feature", "command": "npx nx g @acme/tools:feature --name={name}", "creates": ["libs/*/src/lib/features/**"], "dryRun": "--dry-run", "description": "feature folder with store, service and routes" }
]
```

- `creates`: globs of the files it makes. When an agent writes a new file there by hand, the write hook stops it once and names the command.
- `project` or `tags` limit an entry to some projects; a project can also have its own `generators`.
- `reuse/list-generators.mjs` finds the candidates; keep only what the team really uses. The `extracting-generators` skill adds entries later.

## Orchestration

`orchestration` decides when a delivery runs in the `run-delivery` workflow instead of the main session: `mode` `auto`, `workflow` or `main` (what `auto` weighs is in [handling-requests, "Main session or run-delivery"](../../handling-requests/SKILL.md#main-session-or-run-delivery); `minIndependentBlocks` is its block count); `maxParallel` caps the blocks that run at once; `tokenBudget` is the warning line for one delivery. Older `workflowMinBlocks` and `workflowMinRequests` still work and are read as `minIndependentBlocks`.

## Repeated code

`reuse` sets the check that runs when a block ends: `scan` `builtin` (default), `jscpd`, `cpd`, `command` (your own, in `command`) or `off`; `minLines` is the smallest repeated block reported (6); `include` and `exclude` are globs. `ignoreIdentifiers: true` also finds copies with renamed variables, with more noise. The check shows its note once per finding and never blocks twice.

## Stack skills

One skill per part of the stack that has its own rules: a UI framework, a backend language, the workspace tool, tests, stories. When the plugin has a pack for that part (`${CLAUDE_PLUGIN_ROOT}/stacks/<name>/`, found by `scripts/setup/detect-stacks.mjs`), start from the pack: `scripts/setup/install-stack-skills.mjs` copies it and prints the pack's default globs for `stackSkills`. Each one:

- has a name that says what it does, a gerund suggested (`writing-angular-components`, `working-in-nx`), or the project's own convention, and follows `authoring-skills`;
- says what the project actually does, with paths to two or three files that show it, so the implementer copies the project's pattern instead of a generic one;
- carries the good practice from step 2 only as suggestions with their cost, not as rules the code does not follow yet;
- for Nx or Angular, includes a short note on the official MCP server when it was installed.

Domain packs (`kind: domain` in `stack.json`: `making-uis-accessible`, `composing-screens`, `keeping-pages-fast`, `designing-apis`, `securing-services`, `migrating-databases`, `instrumenting-services`) install the same way and go into `stackSkills` the same way, so the `implementer` and `reviewer` load them for the files they cover without having to decide to. Narrow their default globs to the project's folders (for example only `apps/**` and `libs/ui/**` for accessibility), and fill "This project" with the level the team chose and the checks it already runs. A domain pack the person declines is not written; `researching` can suggest it again later when a request touches its concern.

Map each skill to the globs where it applies, for example `{ "libs/**/*.ts": ["writing-angular-components"], "**/*.spec.ts": ["writing-tests"] }`, or, when a skill holds for one project only, put it in that project's `stackSkills`.

**Packs stay current.** A pack skill carries `.zero-friction-pack.json` (its pack and the hash of the pack's text). When the plugin's pack changes, `check-stack-skills.mjs` lists the skill as older than the pack, and `install-stack-skills.mjs --update` replaces the pack's text while keeping the project's "This project" section and any file the project added. A skill the project wrote on its own about the same subject as a pack (a `repo-angular` next to `working-in-angular`) never gets those updates: on a rerun, offer to install the pack in its place, move what is specific to the project into "This project" with `--fill`, remove the old skill and point `stackSkills` to the pack's name.

**Project rules in review.** The `reviewer` reads every skill `stackSkills` maps to a touched file (`config.mjs for <file>` gives `skillFiles`), and only those. So map every skill whose rules a change must follow, not only the stack packs: a library's own architecture or usage skills (in `skills/`, `.agents/skills/` or their mirror) go in `stackSkills` for the library's folders, so a review of a change there checks them. `config.mjs for` on one file of each library lists them under `skillFiles`; a name under `missingSkills` points to a skill the project does not have.

## Checking the result

- The file is valid: `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" validate` exits 0 (errors) and lists warnings for older fields and missing paths.
- Every command runs: `checking-health` runs each one on a sample file.
- `config.mjs for <file>` on one file of each project prints the expected project, stack skills and commands.
- Every name in `stackSkills` has a `.claude/skills/<name>/SKILL.md` with no `<!-- setup:` placeholder left, and no empty skill folder remains: `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/check-stack-skills.mjs"` exits 0, and otherwise prints the exact command that fixes each pending skill. It also lists pack skills older than the plugin's pack, with the `--update` command.
- `config.mjs for <file>` on one file of each library shows no `missingSkills`, and `skillFiles` names the skills a review of that library should apply.
