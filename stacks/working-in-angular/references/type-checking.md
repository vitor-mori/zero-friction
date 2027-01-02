# Type checking Angular templates

Read when choosing the affected type check of an Angular project, or when a type check passed and the build then failed on a template.

Template type errors come only from the Angular compiler (`ngtsc`), which `ng build`, `nx run <project>:build` and `ngc` run, and only on a tsconfig that holds the project's components and its `angularCompilerOptions`: the one the build uses (`tsconfig.lib.json`, `tsconfig.app.json`). `ngc` takes `tsc`'s options, so `ngc -p <that tsconfig> --noEmit` checks types and templates without writing files or bundling. These miss the templates and pass while the build fails: `tsc` in any form (`tsc --noEmit`, `tsc -b`, the `typecheck` target Nx's `@nx/js/typescript` plugin infers), `ngc` on a solution tsconfig (`"files": []` with references) or on `tsconfig.spec.json`, and a tsconfig with `strictTemplates: false` (only the top level of each expression). `strictTemplates` is on by default in Angular 22; before that it was on only when set (`ng new --strict`). So a passing type check counts as "templates checked" only when it is one of the first kind; `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/angular-typecheck.mjs"` reads each project's `typecheck` target and `affectedChecks` and names the ones that miss the templates, with the command that does not. `affectedTests` gets every changed file in `{files}`, `.html`, `.scss` and `.json` included, and `--include` loads a file with no spec beside it as a test, so the command runs the project's specs instead, and the agent narrows by hand with `--include` on the changed `.ts` files.

| Command | Reaches the templates |
|---|---|
| `ngc -p libs/ui/tsconfig.lib.json --noEmit` (the build's tsconfig) | yes |
| `ng build <project>`, `nx run <project>:build` | yes (and bundles: slower) |
| `tsc --noEmit -p libs/ui/tsconfig.lib.json`, `tsc -b` | no |
| Nx `typecheck` inferred by `@nx/js/typescript` (`tsc --build --emitDeclarationOnly`, or `tsc -p <tsconfig> --noEmit` outside a solution setup) | no |
| `ngc -p libs/ui/tsconfig.json` where that file has `"files": []` and references | no: it holds no files |
| `ngc -p libs/ui/tsconfig.spec.json` | only the specs' files, not the build's |
| any of the above with `strictTemplates: false` | only the top level of each expression |

In Nx, give each Angular project a `typecheck` target that runs the `ngc` line (`nx:run-commands`, with `cache: true` and the project's inputs), so `nx affected -t typecheck` reaches the templates and comes from cache when nothing changed. The build's tsconfig excludes specs and stories, so the same target also runs `tsc -p <project>/tsconfig.spec.json --noEmit` and the same for the Storybook tsconfig (`.storybook/tsconfig.json`) when the project has one; otherwise a type error in a spec or a story shows only when its test runs. `angular-typecheck.mjs` counts a target as reaching the templates when one of its commands does.

Sources (read 2026-12-30): [template type checking](https://angular.dev/tools/cli/template-typecheck) and [Angular compiler options](https://angular.dev/reference/configs/angular-compiler-options) (v22.3.4: `strictTemplates` default `true`; `ngc` wraps `tsc` and takes its options), [v20 compiler options](https://v20.angular.dev/reference/configs/angular-compiler-options) (no default given; `ng new --strict` sets it), Nx [TypeScript plugin](https://nx.dev/docs/technologies/typescript/introduction) (Nx 24). `tsc --noEmit` with `composite: true` was tried with TypeScript's latest release that day and runs.
