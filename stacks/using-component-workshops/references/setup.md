# Workshop setup per framework

## Contents

- [Before installing](#before-installing)
- [Storybook: common steps](#storybook-common-steps)
- [React](#react)
- [Vue](#vue)
- [Web components](#web-components)
- [Angular](#angular)
- [Nx workspaces](#nx-workspaces)
- [Story tests and accessibility](#story-tests-and-accessibility)
- [Port-aware scripts](#port-aware-scripts)
- [Upgrading Storybook](#upgrading-storybook)
- [Ladle](#ladle)
- [Histoire](#histoire)
- [Widgetbook (Flutter)](#widgetbook-flutter)

Checked against the official docs on 2026-12-12. Every install below changes package files, so it runs only after the person's yes.

## Before installing

1. Confirm the project needs a workshop (table in SKILL.md).
2. Read the versions that constrain the choice: Node (`node -v`), TypeScript, the framework, Vite or Webpack, and in Nx the `@nx/storybook` peer range (`npm view @nx/storybook@<nx version> peerDependencies`).
3. Pick the Storybook major: 11 when Node is 22.12+, TypeScript 5.9 or 6.x and nothing pins it lower; 10.x in an Nx workspace until `@nx/storybook` accepts 11.

## Storybook: common steps

- New install: `npm create storybook@latest` (pnpm: `pnpm --allow-build=esbuild create storybook@latest`, Yarn: `yarn create storybook@latest`). For 10.x, pin the major in the command (`npm create storybook@10`; not shown in the docs, check `--help`).
- Add-ons: `npx storybook add @storybook/addon-vitest`, `npx storybook add @storybook/addon-a11y`, optional `npx storybook add @storybook/addon-mcp`.
- Lint: `npm install --save-dev eslint-plugin-storybook`, then in `eslint.config.js`:

```js
import storybook from 'eslint-plugin-storybook';
import { defineConfig } from 'eslint/config';

export default defineConfig([...storybook.configs['flat/recommended']]);
```

- Agent skills (Storybook 11, optional, see SKILL.md): `npx storybook automigrate skills` adds `.claude/skills/`, `skills-lock.json` and a section in `AGENTS.md`.
- Add `storybook-static/` to `.gitignore`.

## React

Framework `@storybook/react-vite` (Next.js: `@storybook/nextjs-vite`; Storybook 11 deprecates the Webpack Next.js framework and needs React 18+). Props come from TypeScript types; `propTypes` are no longer read in 11. Lighter alternative: [Ladle](#ladle).

## Vue

Framework `@storybook/vue3-vite`. Storybook 11 requires TypeScript and replaces `framework.options.docgen` with server-side docgen. Alternative already in some projects: [Histoire](#histoire).

## Web components

Framework `@storybook/web-components-vite`. In Storybook 11:

- point `framework.options.customElementsManifest` at the project's `custom-elements.json` (the runtime manifest API is deprecated);
- event, slot and CSS part argTypes get a category suffix, such as `my-change-event`;
- stories without a `render` function no longer log events, so pass `fn()` for each event arg;
- remove `@wc-toolkit/storybook-helpers`, now built in.

## Angular

Two framework packages:

| Package | Needs | Gives |
|---|---|---|
| `@storybook/angular-vite` (preview, stable planned with 11) | Angular 21+, Vite 8+ | Vitest addon, faster dev and HMR, docgen through `angular-component-meta` with no Compodoc, agent tooling |
| `@storybook/angular` (Webpack 5) | Angular per its page 18 to 22; Webpack 5.101+ | works with custom Webpack config; Compodoc docs; no Vitest addon |

`angular-vite` in `.storybook/main.ts`:

```ts
import { defineMain } from '@storybook/angular-vite/node';

export default defineMain({
  stories: ['../src/**/*.stories.ts', '../src/**/*.mdx'],
  framework: { name: '@storybook/angular-vite', options: {} },
});
```

`angular.json` targets use `@storybook/angular-vite:start-storybook` and `@storybook/angular-vite:build-storybook` (no `browserTarget`); run with `ng run <project>:storybook`. Zoneless is the default; set `"zoneless": false` on the target to keep Zone.js. TypeScript `paths` need `vite-tsconfig-paths` or `resolve.alias` in `viteFinal`. SCSS load paths go in `stylePreprocessorOptions` on the target. Animations: add `provideAnimations()` or `provideNoopAnimations()` in an `applicationConfig` decorator, because `angular-vite` no longer converts the animation modules.

Moving from Webpack: `npx storybook automigrate`, then by hand: rewrite `webpackFinal` as `viteFinal`, add `?raw` to direct Markdown imports. The Compodoc path (`features.docgenServer: false`) is a migration aid that Storybook plans to remove in 12.

Webpack package: builders `@storybook/angular:start-storybook` and `@storybook/angular:build-storybook` with `browserTarget`, `compodoc`, `port`, `outputDir`. For speed, add `core: { builder: { options: { lazyCompilation: true, fsCache: true } } }` to `main.ts`.

## Nx workspaces

- `nx add @nx/storybook` (version in step with `nx`), then `nx g @nx/storybook:configuration <project>`; Angular, React and Vue have their own generators that also write stories.
- The plugin `@nx/storybook/plugin` in `nx.json` infers `storybook`, `build-storybook` (cached), `test-storybook` and `static-storybook`.
- Angular start targets wait for the port from `SBCONFIG_PORT`, then the `port` option; pass `--port=<slot port>` so each worktree gets its own.
- Upgrades go through `nx migrate latest` then `nx migrate --run-migrations`. When checked, Nx 24 migrations moved Storybook 10 to `^10.6.2` and listed none for 11; check the migrations page before upgrading a workspace to 11.

## Story tests and accessibility

- Vitest addon: Vite frameworks only; Storybook 11 needs Vitest 4.0+. It adds a Vitest project using `storybookTest` from `@storybook/addon-vitest/vitest-plugin` in browser mode (Playwright provider, Chromium headless). Script: `"test-storybook": "vitest --project=storybook"`.
- In CI: `vitest run --project=storybook`, split with `--shard=N/M` when the job is long; `--coverage` gives coverage from stories.
- a11y: in `.storybook/preview.*` set `parameters: { a11y: { test: 'error' } }`. Rules go in `parameters.a11y.config.rules`, the checked DOM in `parameters.a11y.context`, a stricter ruleset in `parameters.a11y.options.runOnly`.
- Storybook 10 with Webpack has `@storybook/test-runner` against a running Storybook; it is removed in 11.

## Port-aware scripts

The zero-friction scripts replace `{port}` in `ui.storybookUrl` with the worktree's storybook port. Keep the project's script free of a fixed port and pass it at start:

```bash
PORT=$(node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ports.mjs" --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).ports.storybook')
npx storybook dev -p "$PORT" --exact-port --ci
```

`--exact-port` makes a taken port an error instead of a silent move to another port, which would point the screenshot at another branch. Storybook 11 no longer opens a browser on `dev`; `--ci` also skips prompts.

## Upgrading Storybook

- `npx storybook@latest upgrade` runs the automigrations; from 9 or earlier, go to 10 first, because 11 drops the older automigrations.
- 11 removes `@storybook/test-runner`, `@storybook/preset-create-react-app`, the `--preview-url` and `--force-build-preview` flags, Yarn PnP support and Flow syntax in stories; `storybook ai setup` became `storybook skills setup`.
- In 11, reading `argTypes` from the story context throws (read `args`), and `kind`/`story` on the context become `title`/`name`.
- Chromatic users: Chromatic CLI 18.13.1+ for TurboSnap with Vite, Visual Tests addon 5.5.0+.
- Re-run the story tests and `storybook build --test` after the upgrade; both must pass before the PR.

## Ladle

React only, on Vite. `npm install --save-dev @ladle/react`; stories are `*.stories.tsx` in CSF-like form. Commands: `npx ladle serve --port <port>`, `npx ladle build --outDir <dir>`, `npx ladle preview --port <port>`. Config folder `.ladle`. No Vitest addon, MCP server or a11y test level; pair it with Vitest or Playwright tests that import the same components.

## Histoire

Vue 3 (also Nuxt, Quasar), React 18/19 and Svelte 4/5. Install for Vue: `pnpm add -D histoire @histoire/plugin-vue`. Stable line 0.17; the site presents 1.0 as beta, with `histoire test`, an a11y plugin, visual baselines and an MCP server. The CLI port flag was not confirmed in the docs; read `npx histoire dev --help` before recording the start command.

## Widgetbook (Flutter)

1. Next to the app's `pubspec.yaml`: `flutter create widgetbook --empty` (optionally `--platforms=web,macos`), then rename the package in `widgetbook/pubspec.yaml` to `widgetbook_workspace`, so it does not clash with the `widgetbook` package.
2. In `widgetbook/`: `flutter pub add widgetbook widgetbook_annotation dev:widgetbook_generator dev:build_runner`, and add the app as a path dependency (`your_app: path: ../`).
3. One file per component with use-cases:

```dart
import 'package:flutter/widgets.dart';
import 'package:widgetbook_annotation/widgetbook_annotation.dart' as widgetbook;
import 'package:your_app/cool_button.dart';

@widgetbook.UseCase(name: 'Default', type: CoolButton)
Widget buildCoolButtonUseCase(BuildContext context) => const CoolButton();
```

4. `lib/main.dart` holds a `WidgetbookApp` annotated with `@widgetbook.App()` returning `Widgetbook.material(directories: directories)` from the generated `main.directories.g.dart`.
5. Generate with `dart run build_runner build -d`; run with `flutter run -d web-server --web-port <port>` for a browser URL the capture script can open.

Widgetbook Cloud (reviews, visual and a11y regression, sharing) is optional: free up to 1,000 snapshots a month, paid plans from $149 a month. Golden tests in `flutter test` are the free option. Widgetbook 4.0 is in prerelease; stay on 3.x until it is stable.
