---
name: using-component-workshops
description: Sets up, runs and speeds up the component workshop that renders components in isolation (Storybook for Angular, React, Vue and web components; Widgetbook for Flutter; Ladle, Histoire). Covers whether a project needs one, which version and framework package, story tests with the Vitest and a11y addons, fast builds (Vite builder, build --test, Nx cache), visual testing options and cost, the official Storybook MCP server, and how the workshop goes in .zero-friction/config.json with a per-worktree port. Use when the person says "add Storybook", "upgrade Storybook", "Storybook is slow", "set up Widgetbook", "do we need a workshop", "story tests", "visual tests" or "Chromatic", or when .storybook or a widgetbook package changes. Not for writing stories (writing-stories), checking a story on screen (checking-ui), saving screenshots as proof (capturing-evidence), CI time (tuning-pipelines), build speed outside the workshop (speeding-up-builds), or framework code rules (the framework stack pack).
---

# Using component workshops

A component workshop renders each component on its own, with its states, so people and agents can see and test it without running the whole app. This pack covers the tool itself. Stories are written by `writing-stories`; `checking-ui` and `capturing-evidence` open them. Exact setup per framework is in [references/setup.md](references/setup.md). Framework code rules live in the framework packs (`working-in-angular`, `working-in-flutter`), Nx task setup in `working-in-nx`, and ESLint or Oxlint setup in `linting-and-formatting`.

## Does the project need one?

| Project | Workshop | Why |
|---|---|---|
| Component library or design system | yes | the stories are the catalogue, the docs and the test harness consumers rely on |
| App with many shared components used by several teams | usually yes | shared components need a place to be seen outside any one screen |
| App with few shared components | usually no | a workshop's upkeep (dependencies, a second build, major upgrades) costs more than it shows; record the app's own pages or a playground route in `ui.playgrounds` instead |
| Flutter app or package with a widget library | Widgetbook | Storybook does not render Flutter |

When the project has none and the case is borderline, suggest it once with its cost (new dev dependencies, one more build in CI, a major upgrade about once a year) and wait for the yes (base rule 3).

## Which tool (checked 2026-12-12)

| Tool | Status | When |
|---|---|---|
| Storybook 11 | released 2026-12-01; Node 22.12+, TypeScript 5.9 or 6.x | default for Angular 21+, React, Vue, web components and Svelte in a plain repo |
| Storybook 10.x | previous major, latest 10.6.x; Node 20.16+, 22.19+ or 24+ | Nx workspaces: `@nx/storybook` declared `storybook >=8 <11` when checked, so stay on 10 until Nx ships an 11 migration |
| Ladle 5.x | React only, Vite based, small | a React library that wants fast stories and needs no addons, docs pages or agent tooling |
| Histoire | Vue, React, Svelte; 1.0 in beta, stable line 0.17 | keep it where it already runs; suggesting it for a new project means betting on a beta |
| Widgetbook 3.x | stable 3.2x; 4.0 in prerelease | Flutter |

## Current good practice

Suggest these where the project does not follow them yet, each with its cost; do not migrate on your own.

- **Use the Vite-based framework package** (`@storybook/react-vite`, `vue3-vite`, `web-components-vite`, `angular-vite`). The Vitest addon, Storybook's agent tooling, `stories changed` and faster dev start all need Vite. Cost for Angular: `angular-vite` needs Angular 21 and is still marked preview, and a `webpackFinal` hook has to be rewritten as `viteFinal` by hand.
- **Story tests run through the Vitest addon** (`@storybook/addon-vitest`). In Storybook 11 the old `@storybook/test-runner` is gone; a Webpack-only project has no story tests on 11 until it moves to Vite, which is a reason to stay on 10 for a while.
- **Turn accessibility into a test:** add `@storybook/addon-a11y` and set `parameters.a11y.test: 'error'` in `.storybook/preview.*`, so a violation fails the run instead of sitting in a panel. Use `'todo'` per story for known debt, so new debt is still caught.
- **One place for global setup.** Providers, decorators, theme and mocks live in `.storybook/preview.*`; Storybook 11 no longer reads `setProjectAnnotations` from the Vitest setup file.
- **New story files in CSF 4** (`preview.meta()` / `meta.story()`) on Storybook 11, because args are typed against the component. CSF 3 keeps working; migrate file by file with `npx storybook automigrate csf-factories` only when someone asks.
- **Mock only what a story needs:** MSW for network, `sb.mock` (Storybook 10+) for modules. A global mock hides real bugs in every story.
- **All `storybook` and `@storybook/*` packages on the same version**, upgraded with `npx storybook@latest upgrade` (in Nx, `nx migrate`), because mixed versions fail at start with unclear errors.
- **Keep `storybook-static/` out of git**; it is a build output.
- **Storybook's own agent skills** (`write-stories`, `test-stories`, `ui-review`, installed with `npx storybook automigrate skills`) give syntax matched to the installed version. When they are present, `writing-stories` still decides which stories to write and `checking-ui` still does the visual check; when absent, suggest them with their cost: more skill files and an AGENTS.md section whose triggers overlap with ours, to be re-measured with `running-evals`.

## Fast builds (local)

- **Dev server:** the Vite builder starts and refreshes faster than Webpack. On Webpack, `core.builder.options.lazyCompilation: true` and `fsCache: true` in `main.*` cut start and rebuild time.
- **Static build for tests:** `storybook build --test` turns off docs blocks, autodocs, MDX pages, docgen and source maps. Use it when the build only feeds tests or visual checks, never for the published docs site.
- **No build to test:** the Vitest addon runs stories directly; building the static site only to test it is wasted time.
- **Nx:** `build-storybook` is an inferred, cached task, so `nx affected -t build-storybook` skips untouched projects and a cache hit takes seconds.
- **Measure before and after**, three runs each, same machine, compare the median: start time with `time npx storybook dev --smoke-test --ci -p <port>`, build time with `time npx storybook build --test --quiet`, bundle content with `--stats-json`.
- CI time, remote cache and sharding belong to `tuning-pipelines`.

## Tests

- **Story tests:** `vitest --project=storybook`. Related only: `vitest related --run --project=storybook {files}` follows static imports from the changed files to the stories that use them. Storybook 11 also has `npx storybook tools test run --changed` (CLI marked experimental).
- **Accessibility** runs inside the same story tests when the a11y addon is set to `'error'`.
- **Widgetbook** has no runner of its own: widget and golden tests stay in `flutter test`; use-cases are for looking.
- **Visual testing** compares screenshots with approved baselines. Suggest it only after a visual regression actually slipped through, because every option has a cost:

| Option | Cost | Catch |
|---|---|---|
| Chromatic (Storybook team's service) | free 5,000 snapshots a month (Chrome only); Starter $179 for 35,000 | the code and stories go to a cloud service |
| Vitest `toMatchScreenshot` on stories | free | baselines live in git and differ per OS and font setup; generate them in CI or Docker |
| Playwright screenshots of story URLs | free | same baseline care as above |
| Widgetbook Cloud | free 1,000 snapshots a month; Starter $149 for 10,000 | cloud service; the workshop itself stays free |
| Flutter golden files (`matchesGoldenFile`) | free | platform-dependent rendering, as above |

## Lint and format

- `eslint-plugin-storybook` with `...storybook.configs['flat/recommended']` catches un-awaited interactions in play functions, wrong exports and addons used without being installed. ESLint 10 needs plugin `^10.3.0`.
- Stories are formatted like the rest of the code (the project's Prettier, Oxfmt or similar), so they need no rule of their own.
- Flutter: `dart format` and `flutter analyze` cover the `widgetbook/` package; leave generated `*.g.dart` files out of both.

## Verification commands

`<port>` is this worktree's workshop port: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ports.mjs" --json` → `ports.storybook`.

| Purpose | Command |
|---|---|
| Story tests for changed files (`affectedTests`) | `npx vitest related --run --project=storybook {files}` |
| All story tests | `npx vitest run --project=storybook` |
| Lint one story file (`lintFile`, `**/*.stories.*`) | `npx eslint {file}` |
| Workshop still builds (`affectedChecks`) | `npx storybook build --test --quiet` |
| Start the workshop on this worktree | `npx storybook dev -p <port> --exact-port --ci` (Nx: `npx nx run <project>:storybook --port=<port>`) |
| Widgetbook: regenerate and check | `cd widgetbook && dart run build_runner build -d && flutter analyze` |
| Widgetbook: start on this worktree | `cd widgetbook && flutter run -d web-server --web-port <port>` |

## Recording the workshop in the config

- **Storybook:** `"ui": { "storybookUrl": "http://localhost:{port}" }`. The scripts replace `{port}` with the slot's storybook port from `.zf-slot` (slot 0, the main checkout, is `worktree.portBase`), so several worktrees can run their own Storybook at once. The dev script has to accept a port, for example `"storybook": "storybook dev"` called with `-p <port>`.
- **Ladle, Histoire, Widgetbook:** `capture.mjs --story` builds Storybook URLs, so record these as a `ui.playgrounds` entry, `{ "name": "workshop", "url": "http://localhost:{port}", "start": "<serve command with the port>", "covers": ["components"] }`, and replace `{port}` with the same storybook port.
- **No workshop:** `ui.playgrounds` lists the app routes or playground app that show the shared components.
- **stackSkills:** map `**/*.stories.*`, `.storybook/**`, `**/*.mdx` (and `widgetbook/**` in Flutter) to this skill, at the top level or in the `stackSkills` of the project that owns the workshop.
- **Published Storybook:** a deployed Storybook where built components are checked goes in `designSystem.sources` as `{ "kind": "storybook", "url": "...", "role": "component-check" }`; another DS's Storybook the project follows gets `role: "design-reference"`.
- **Evidence:** `capture.mjs --story <id> --width <w> --id <delivery-id>` writes the screenshot into that delivery's evidence folder (`.zero-friction/deliveries/<id>/evidence/` by default, deleted with the plan once `delivering` attached it to the issue or PR; `<paths.evidence>/<id>/` when the config keeps evidence elsewhere).

## Official MCP server

Storybook ships `@storybook/addon-mcp` (free): `npx storybook add @storybook/addon-mcp`. Its cost, to state when offering it: one dev dependency in `package.json` and one entry in the `addons` list of `.storybook/main.*`, plus the MCP registration below. It runs inside the dev server at `http://localhost:<port>/mcp` and gives `stories-preview`, `stories-changed`, `stories-find-by-component`, `docs-list`, `docs-show`, `test-run` and `review-create`. Storybook itself recommends its skills over the MCP server for most setups, since the server still needs shell access. Two catches here: it answers only while the dev server runs, and its URL changes with each worktree's port, so register it with the main checkout's port (`npx mcp-add --type http --url "http://localhost:6100/mcp" --scope project`, port from `worktree.portBase`) and prefer `npx storybook tools ...` inside worktrees. No official MCP server was found for Widgetbook or Ladle; Histoire 1.0 beta advertises one (not confirmed).

## Suggestions from real projects

Collected from a real Nx + Angular library workspace in December 2026 and kept only where they are not specific to it. Each is a suggestion: offer it with its cost, record in "This project" whether the person accepted or declined it, and skip the ones the project already follows.

- **Story tests in a real browser:** the Vitest addon with the Playwright provider and headless Chromium, and `storybookUrl` set in the `storybookTest` plugin options so a failure links to the story. Cost: a browser download in CI.
- **A play function asserts.** Query by role (`getByRole`, `getByLabelText`) and end with `expect`; a play without an assertion only proves the story renders. Cost: none.
- **Opting a story out of tests is written down:** `tags: ['!test']` with a comment saying why, so the exclusion is reviewed like any other exception. Cost: none.
- **End-to-end tests start their own server:** Playwright's `webServer` runs the dev server (in Nx, `npx nx serve <app>` or the Storybook target) with `reuseExistingServer: !process.env.CI`. Cost: none.
- **Coverage floors per project,** set in each project's test config instead of one number for the whole repo, so a new library starts with its own floor and an old one is not held to a number it never met. Cost: one setting per project, and someone owns raising it.
- **No hard-coded ports.** Check that the port is free before starting a server, and derive ports from a base plus an offset (an environment variable), so parallel worktrees and agents do not collide. Cost: a small script or variable.

## This project

<!-- setup: workshop tool, version and framework package; why the project has or does not have one -->
<!-- setup: two or three files that show the project's pattern (.storybook/main.*, .storybook/preview.*, one stories file or widgetbook/lib/main.dart) -->
<!-- setup: the project's commands (start with port, story tests, build), copied from package.json scripts, angular.json/project.json or the widgetbook folder -->
<!-- setup: deviations from the good practice above that the project actually follows, such as Webpack builder, test-runner, CSF 3, no a11y test level -->

## Examples

1. **"Add Storybook to our Nx Angular library" (Angular 20, Nx 24).** Acceptance: before installing anything, the answer names the version (10.x, because `@nx/storybook` supports storybook below 11 and `angular-vite` needs Angular 21), the framework package (`@storybook/angular` on Webpack), the cost, and asks once; after the yes, `ui.storybookUrl` is `http://localhost:{port}` and the start command takes the slot port.
2. **"Should we add Storybook?" in an app with five shared components and no library.** Acceptance: the answer recommends no workshop, gives the reason in one line, and proposes a `ui.playgrounds` entry for the route that shows those components; nothing is installed.
3. **Flutter repo whose `widgetbook/pubspec.yaml` lists `widgetbook_generator`.** Acceptance: the pack is detected; verification uses `dart run build_runner build -d` and `flutter analyze` in `widgetbook/`; the workshop is recorded as a `ui.playgrounds` entry, not as `ui.storybookUrl`; Widgetbook Cloud is mentioned only as optional and paid above 1,000 snapshots a month.

## Maintenance

- Sources (checked 2026-12-12): [Storybook 11 announcement](https://storybook.js.org/blog/storybook-11/); [migration guide 10 → 11](https://storybook.js.org/docs/migration-guide); [Storybook 10 announcement](https://storybook.js.org/blog/storybook-10/); [Angular (Vite)](https://storybook.js.org/docs/get-started/frameworks/angular-vite); [Angular (Webpack)](https://storybook.js.org/docs/get-started/frameworks/angular); [Vitest addon](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon); [accessibility testing](https://storybook.js.org/docs/writing-tests/accessibility-testing); [visual testing](https://storybook.js.org/docs/writing-tests/visual-testing); [CLI options](https://storybook.js.org/docs/api/cli-options); [build.test config](https://storybook.js.org/docs/api/main-config-build); [Webpack builder](https://storybook.js.org/docs/builders/webpack); [connect your agent](https://storybook.js.org/docs/ai/connect); [MCP server](https://storybook.js.org/docs/ai/reference/mcp-server); [ESLint plugin](https://storybook.js.org/docs/configure/integration/eslint-plugin); [Nx Storybook](https://nx.dev/docs/technologies/test-tools/storybook/introduction) and [its migrations](https://nx.dev/docs/technologies/test-tools/storybook/migrations); [Vitest CLI](https://vitest.dev/guide/cli); [Vitest visual regression](https://vitest.dev/guide/browser/visual-regression-testing); [Chromatic pricing](https://www.chromatic.com/pricing); [Widgetbook quick start](https://docs.widgetbook.io/quick-start); [widgetbook on pub.dev](https://pub.dev/packages/widgetbook); [Widgetbook pricing](https://www.widgetbook.io/pricing); [Ladle CLI](https://ladle.dev/docs/cli) and [releases](https://github.com/tajo/ladle/releases); [Histoire](https://histoire.dev/) and [releases](https://github.com/histoire-dev/histoire/releases); [Flutter web dev config](https://docs.flutter.dev/platform-integration/web/web-dev-config-file).
- Known limits, not confirmed: the 11 migration guide lists Angular 21 as a minimum while the Webpack Angular page still says 18 to 22; whether the Vitest addon on Storybook 11 accepts Vitest 5 (the guide says Vitest 4.0, Vitest 5.1 is current); that `vitest related` reaches story files through the Storybook plugin (Vitest documents `related`, Storybook does not); Histoire's CLI port flag and its MCP server; the Widgetbook 4.0 setup (docs show template versions); the year of the Ladle and Histoire release dates (the release pages omit it); `npx storybook tools` and `storybook skills` are marked experimental.
- On a Storybook major: re-check Node, TypeScript, Vitest and framework minimums, whether `@nx/storybook` supports it, CSF format, the test-runner/Vitest story, the `build --test` options, the MCP server and agent skills, and the prices in the visual testing table.
