---
name: working-in-angular
description: Guides writing and reviewing Angular application and library code in the project's version. Use when a change touches *.ts, *.html or *.scss in an Angular project, or the person mentions Angular, a component, a signal, Signal Forms, zoneless, ng build, ng test, angular.json or a library entry point. Not for Nx affected or caching (working-in-nx), CI time (tuning-pipelines), build measurement (speeding-up-builds), or Storybook stories (writing-stories).
---

# Working in Angular

Angular ships a major every six months and the recommended pattern changes with it, so the first step on any change is reading `@angular/core` in `package.json`. v22 is current: `@angular/core` 22.3.4 (2026-12-17), `@angular/cli` and `@angular/build` 22.3.2; the next minor, 22.4, is expected around January 2027 and v23 around June 2027. v22 active support ends 2027-06 and its LTS 2028-06; v21 is in LTS until June 2027. Write what the project's version supports and what its files already do; offer newer patterns as suggestions with their cost (base rule 3), never as a silent migration.

When the repository is an Nx workspace, `working-in-nx` owns the workspace commands (affected, cache, graph, generators); this skill owns the Angular code inside the projects.

## Current good practice

Detail, code shapes and the version each rule needs are in [references/patterns.md](references/patterns.md).

- **Standalone only.** Components, directives and pipes are standalone by default since v20; leave out `standalone: true` and import only the directives and pipes a template uses, because `CommonModule` pulls in what the template does not need.
- **Signals for state.** `signal()` for local state, `computed()` for derived state, `linkedSignal()` for state that resets when a source changes. Update with `set`/`update`. Templates read signals, so change detection knows exactly what changed.
- **Signal-based component API.** `input()` / `input.required()`, `output()`, `model()` for two-way binding, and `viewChild()` / `contentChildren()` queries instead of the decorators, because they are typed, reactive and work zoneless.
- **Change detection.** New apps are zoneless since v21 and OnPush by default since v22 (`ChangeDetectionStrategy.Default` is now `Eager`). In an older app, setting `OnPush` explicitly is the cheap step toward zoneless; removing zone.js is a migration to propose, not to do in passing.
- **Built-in control flow.** `@if`, `@for` with a `track` expression, `@switch` (v22 adds `@default never;` for exhaustive unions). `track` by a stable id keeps DOM nodes when the list changes.
- **Injection.** `inject()` instead of constructor parameters; in v22, `@Service()` replaces `@Injectable({ providedIn: 'root' })` for singletons.
- **Async reads as resources.** `httpResource()` for GET requests and `resource()` for other async reads (stable in v22); guard `value()` with `hasValue()` because reading it in error state throws. Mutations (POST, PUT, DELETE) stay on `HttpClient`.
- **Forms.** Signal Forms (`form()`, `[formField]` from `@angular/forms/signals`) are stable in v22 and the recommended choice for new forms; in v21 they are experimental. Otherwise typed reactive forms. One form uses one system.
- **Defer what is heavy.** `@defer (on viewport)` with `@placeholder` for below-the-fold or rarely used parts; deferred dependencies are standalone and not referenced elsewhere in the same file, otherwise they are bundled eagerly.
- **SSR when the project has it.** `provideClientHydration()` enables incremental hydration by default since v22 (`withNoIncrementalHydration()` turns it off; before v22 it needs `withIncrementalHydration()`); use `hydrate on …` triggers on `@defer` blocks, `PendingTasks` for async work the server waits for, and no direct `window`/`document` access outside `afterNextRender`.
- **Templates stay simple.** `[class.x]` and `[style.x]` bindings instead of `ngClass`/`ngStyle`; the `host` object instead of `@HostBinding`/`@HostListener`; logic in `computed()` rather than in the template.
- **Accessibility** (the rules and the level are owned by `making-uis-accessible`). In Angular: Angular Aria (stable in v22) or CDK a11y for composite widgets, focus moved on route change, and angular-eslint's `templateAccessibility` rules on every template.
- **Styling.** Emulated encapsulation (the default); a component's theming API is a set of CSS custom properties read with fallbacks, so consumers restyle it without `::ng-deep`, which the Angular team discourages for new code.
- **Error boundaries.** `@boundary { … } @error (let err) { … }` (developer preview since v22.2) catches render errors in a block; several `@error … when` blocks pick by error, `$reset` retries. It does not catch errors from `<ng-content>`. Being a developer preview, offer it as a suggestion, not as the default.

Library authoring (public API, entry points, peer dependencies, the v22.3 library builder versus ng-packagr, and the Nx executors) is in [references/libraries.md](references/libraries.md).

## Fast builds

The CI side (cache restore between runs, affected-only, sharding) belongs to `tuning-pipelines`; generic measurement method is in `speeding-up-builds`.

- **Builder.** `@angular/build:application` (esbuild for builds, Vite for `ng serve`) is the default. Webpack (`@angular-devkit/build-angular:browser`) is deprecated since v22. Moving over is `ng update @angular/cli --name use-application-builder` (in Nx, through `nx migrate`; see `working-in-nx`); its cost is re-checking custom webpack config, which has no direct equivalent.
- **Disk cache.** On by default in `.angular/cache`, but `cli.cache.environment` defaults to `local`, so CI gets no cache unless it is set to `ci` or `all` and the folder is restored. `ng cache info` shows the state; `ng cache clean` gives a cold baseline.
- **Incremental work.** `ng serve`, `ng build --watch` and `ng test` (watch by default in a terminal) rebuild only what changed; keep one running instead of repeated cold builds. Since v22.3 the cache is scoped per project and builder, and the library builder keeps a TypeScript incremental cache.
- **What slows builds:** the webpack builder; CommonJS dependencies (the CLI warns about each); long Sass `@import` chains and large global stylesheets; production optimization during development (use `--configuration development`); a cache folder deleted by a clean script.
- **Measure** cold versus warm: `npx ng cache clean && time npx ng build --configuration development`, then the same command again. Bundle size is guarded by `budgets` in `angular.json` (default: warning at 500 kB, error at 1 MB initial).

## Tests

- **Runner.** Vitest is the default and stable since v21, through `@angular/build:unit-test` with jsdom (or happy-dom if installed). Karma still works with `runner: "karma"`. The experimental Jest and Web Test Runner builders were removed; a project on Jest uses a third-party builder, so keep it unless the person asks to move.
- **Only related tests.** `ng test <project> --no-watch --include <path>`, paths relative to the workspace or the project's source root: a folder includes every spec inside it; a file includes `<name>.spec.<ext>` or `<name>.test.<ext>` beside it when one exists, and otherwise the file itself as a test. So pass `.ts` files only: `user-card.html` has no `user-card.spec.html` and would be loaded as a test; for a changed template or style, pass the component's `.ts`. `--include` is an array option: repeat it for each path (`--include a.ts --include b.ts`). `--filter <regex>` narrows by test name. A plain `vitest related` does not compile Angular templates, so the template default of the plugin does not apply here.
- **Fast feedback.** `ng test` in watch mode reruns only affected specs. In tests, prefer `await fixture.whenStable()` over `fixture.detectChanges()` because TestBed is zoneless by default; `fakeAsync` needs the zone.js polyfill, so new tests use native `async` and Vitest fake timers.
- **Component harnesses** (`@angular/cdk/testing`, `TestbedHarnessEnvironment.loader(fixture)`) for anything that uses Material, CDK or the project's own harnesses, so tests survive DOM changes.
- Moving from Karma/Jasmine: `ng g @schematics/angular:refactor-jasmine-vitest` (experimental; in Nx, check the installed `@nx/angular` generators and migrations first, see `working-in-nx`) rewrites specs; the builder switch and Karma file removal stay manual. Cost: one PR per project, review every `fakeAsync`.

## Lint and format

- **angular-eslint** (`ng add angular-eslint`, version matches the Angular major; ESLint 9+ flat config only): `angular.configs.tsRecommended` with `processor: angular.processInlineTemplates` on `**/*.ts`, `templateRecommended` and `templateAccessibility` on `**/*.html`.
- **Prettier** with the `angular` parser for `*.html` (an `overrides` entry), so control flow blocks are formatted.
- **Oxlint** has no Angular template linting and its JS plugins do not support Angular files yet. It can run first for the TypeScript rules it covers (`oxlint && eslint`), with `eslint-plugin-oxlint` turning off the duplicates in ESLint; angular-eslint stays for Angular rules and templates. **Oxfmt** formats Angular (`.component.html` directly, other HTML through `associations`), and the CLI uses it for generated files since v22.3. Switching formatter is a team decision with a one-time diff across the repository.

## Verification commands

Setup copies these into `.zero-friction/config.json` `commands` (or into one project's `commands` when the workspace has several), with `<project>` replaced. In an Nx workspace, use the `working-in-nx` commands instead. `fullCheck` is a list of named items; whoever runs it runs every item and reports each by its `name`.

| Purpose | Command |
|---|---|
| Format one file (`formatFile`) | `npx prettier --write {file}` |
| Lint one file, TS and templates (`lintFile`) | `npx eslint {file}` |
| Type and template check (`affectedChecks`, every turn) | `npx ngc -p <project>/tsconfig.lib.json --noEmit` (or `tsconfig.app.json`: the tsconfig the build uses), as the project's `typecheck` target in Nx, which also runs `tsc -p <project>/tsconfig.spec.json --noEmit` and the Storybook tsconfig's, since the build's tsconfig leaves out specs and stories; the build goes in `fullCheck` |
| Tests related to changed files (`affectedTests`) | `npx ng test <project> --no-watch` |
| Related tests for one file, by hand | `npx ng test <project> --no-watch --include <file>.ts` |
| Full check (`fullCheck`) | `[{ "name": "lint", "run": "npx ng lint" }, { "name": "test", "run": "npx ng test --no-watch" }, { "name": "build", "run": "npx ng build <project> --configuration development" }]` |
| Library build | `npx ng build <library>` |

The Stop hook runs `affectedChecks` at the end of every turn that changed files, so a full `ng build` there costs a build per turn; it goes in `fullCheck`, which runs before a push.

**Which check reaches the templates.** Only the Angular compiler reads templates: `ngc -p <the build's tsconfig> --noEmit`, `ng build` or `nx run <project>:build`. `tsc` in any form (the `typecheck` Nx infers included), `ngc` on a solution or spec tsconfig, and `strictTemplates: false` pass while the build fails, so they never count as "templates checked". `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/angular-typecheck.mjs"` names the targets that miss them; the why and the cases are in [references/type-checking.md](references/type-checking.md).

## Official MCP server

The Angular CLI MCP server: `claude mcp add angular-cli -- npx -y @angular/cli mcp` (arguments from angular.dev; `--read-only` or `--local-only` restrict the tools). Tools: `get_best_practices`, `search_documentation` (angular.dev for the project's version), `list_projects`, `run_target`, `devserver_start` / `devserver_stop` / `devserver_wait_for_build`, `onpush_zoneless_migration`, `ai_tutor`. Use `search_documentation` before trusting memory for an API, and `onpush_zoneless_migration` to plan (not apply) that migration. Cost: a local Node process per session and the tool definitions in context; the docs tools need network.

**Official agent skills (optional).** The Angular team publishes `angular-developer` and `angular-new-app` (`npx skills add https://github.com/angular/skills`, see [agent skills](https://angular.dev/ai/agent-skills)). They overlap with this pack and with the MCP's `get_best_practices`, so two sets of rules can disagree; read them before installing, offer them only when the person asks for vendor guidance, and record in "This project" which one wins. Cost: more skill text in context and a second source to keep in step.

## Suggestions from real projects

Collected from a real Nx + Angular library workspace in December 2026 and kept only where they are not specific to it. Each is a suggestion: offer it with its cost, record in "This project" whether the person accepted or declined it, and skip the ones the project already follows.

- **Strict compiler options.** `"strict": true` in `tsconfig.json`, and in `angularCompilerOptions`: `strictTemplates`, `strictInjectionParameters`, `strictInputAccessModifiers`, `typeCheckHostBindings` and `extendedDiagnostics` with `"defaultCategory": "error"`. Cost: an older app can show hundreds of errors at once; turn them on one project at a time, and confirm each option exists in the installed version with the MCP's `search_documentation`.
- **New apps start modern:** zoneless, SCSS, Vitest and Playwright. With the CLI: `ng new <name> --zoneless --style=scss`; in Nx, `npx nx g @nx/angular:application ... --unitTestRunner=vitest-angular --e2eTestRunner=playwright` (seen in use; check `--help` for the installed version). Cost: none for a new app; for an existing one each switch is its own migration.
- **Playwright for end-to-end tests** instead of Cypress, and Vitest instead of Karma for unit tests. Cost: one migration PR per project; existing Cypress specs are rewritten, not converted.
- **TestBed only for what renders.** Services, pure functions and signals logic are tested as plain classes and functions, which is faster and needs no fixture. Cost: none.
- **`effect()` only for side effects** (logging, syncing with a non-Angular API). Derived state is `computed()` or `linkedSignal()`, because an effect that writes signals reruns in ways that are hard to follow. Cost: none for new code.
- **`templateUrl` once a template is more than a few lines,** so the HTML gets the template linter and formatter without the inline processor. Cost: one more file per component; some teams prefer inline for small components, so this one is the person's taste.
- **The MCP's best practices, then the project's.** With the angular-cli MCP, call `list_projects`, then `get_best_practices`, and apply them only where "This project" does not record a different choice. Cost: one MCP call per session.
- **Fix the bundle before raising the budget.** When a `budgets` error fires, find what grew (`ng build --stats-json`, then a bundle analyzer) before touching the limit. Cost: some investigation time.
- **In Nx with buildable libraries,** `buildLibsFromSource: false` on the app's build reuses each library's cached build instead of compiling its sources again. Cost: every library needs its own build target; Nx describes this as worth it only in large workspaces, so measure first.

## This project

<!-- setup: Angular version from package.json, builder per project, zoneless or zone.js, test runner -->
<!-- setup: two or three files that show the project's pattern (a component, a service, a spec) -->
<!-- setup: the project's commands -->
<!-- setup: deviations from the good practice the project actually follows, such as decorator inputs, NgModules, Karma or ng-packagr, with the reason when known -->

## Examples

1. **"Add a user card that shows name and avatar"** in a v22 app. Acceptance: a standalone component with `input.required<User>()`, no `standalone: true` and no explicit `OnPush`, `@if` in the template, `NgOptimizedImage` or a plain `<img>` with `alt`, a spec run with `ng test <project> --no-watch --include` on the new file, and lint passes on both `.ts` and `.html`.
2. **"Load orders from the API and show them"** in a v20 app with constructor injection. Acceptance: the new code follows the project's existing pattern (HttpClient with the async pipe or `toSignal`), and the reply offers `httpResource` and `inject()` as a suggestion with the version and migration cost, without editing other files.
3. **"Builds are slow on CI"** in a project with `cli.cache` unset. Acceptance: the skill points out that the cache is local-only by default and hands the CI change to `tuning-pipelines` with the measurement; no workflow file is edited.

## Maintenance

- Re-checked 2026-12-23: versions from npm (`npm view @angular/core time`, `@angular/cli`, `@angular/build`), [releases](https://angular.dev/reference/releases) (read 2026-12-23), [@boundary](https://angular.dev/api/core/@boundary) (read 2026-12-23; compiler 22.2.0), [agent skills](https://angular.dev/ai/agent-skills) (read 2026-12-23). Confirmed current that day: `ChangeDetectionStrategy.Eager` equals the old `Default` and OnPush is the default, Vitest is the unit runner (`@angular/build` peers `vitest ^4.0.8 || ^5`), the MCP flags `--read-only` and `--local-only`, and `ng test --include` is an array option. Re-checked 2026-12-27: [ng test](https://angular.dev/cli/test) (v22.3.4) and the unit-test builder's `test-discovery.ts` on the angular-cli main branch (a file with no spec beside it is taken as a test itself), [withNoIncrementalHydration](https://angular.dev/api/platform-browser/withNoIncrementalHydration) (incremental hydration on by default, stable since v22.0), [provideCssVarNamespacing](https://angular.dev/api/platform-browser/provideCssVarNamespacing) (stable, v22.3.4 docs).
- Other sources, checked 2026-12-12: [v22 announcement](https://blog.angular.dev/announcing-angular-v22-c52bb83a4664), [v21 announcement](https://blog.angular.dev/announcing-angular-v21-57946c34f14b) (old: more than six months), [best practices for AI](https://angular.dev/ai/develop-with-ai), [MCP server](https://angular.dev/ai/mcp), [zoneless](https://angular.dev/guide/zoneless), [ng cache](https://angular.dev/cli/cache), [build migration](https://angular.dev/tools/cli/build-system-migration), [ng test](https://angular.dev/cli/test), [testing](https://angular.dev/guide/testing), [Karma to Vitest](https://angular.dev/guide/testing/migrating-to-vitest), [CLI v22.3.0 release](https://github.com/angular/angular-cli/releases/tag/v22.3.0), [angular-eslint](https://github.com/angular-eslint/angular-eslint), [Oxc compatibility](https://oxc.rs/compatibility), [Prettier options](https://prettier.io/docs/options). Pattern and library sources are listed in each reference.
- Re-checked 2026-12-30: [template type checking](https://angular.dev/tools/cli/template-typecheck) and [compiler options](https://angular.dev/reference/configs/angular-compiler-options) (v22.3.4: `strictTemplates` and `typeCheckHostBindings` default `true`; `ngc` wraps `tsc` and takes its options); the [v20 compiler options](https://v20.angular.dev/reference/configs/angular-compiler-options) give no default for `strictTemplates` (set by `ng new --strict`); Nx's [TypeScript plugin](https://nx.dev/docs/technologies/typescript/introduction) (Nx 24) infers `typecheck` as `tsc --build --emitDeclarationOnly`, or `tsc -p <tsconfig> --noEmit` outside a solution setup.
- Known limits: the Claude Code form of the MCP command wraps the arguments angular.dev shows for other clients; whether one `--include` followed by several space-separated paths works (rather than one `--include` per path) is not confirmed; the cost of zoneless for third-party libraries that rely on zone.js varies per library.
- On a new minor or major (next: 22.4 around January 2027, v23 around June 2027): re-check the supported-versions table, the defaults of `ng new` (change detection, test runner, builder), what moved from developer preview to stable (`@boundary` among them), the MCP tool list, the angular-eslint major, and the migrations listed in references/patterns.md.
