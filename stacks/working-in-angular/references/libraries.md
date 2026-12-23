# Angular libraries

## Contents

- [Which builder the project uses](#which-builder-the-project-uses)
- [Public API](#public-api)
- [Entry points](#entry-points)
- [Dependencies](#dependencies)
- [Build output and compatibility](#build-output-and-compatibility)
- [Consuming the library inside the workspace](#consuming-the-library-inside-the-workspace)
- [Moving from ng-packagr to the library builder](#moving-from-ng-packagr-to-the-library-builder)
- [In Nx](#in-nx)
- [Checks before a release](#checks-before-a-release)
- [Sources](#sources)

## Which builder the project uses

Read the library's `build` target in `angular.json` (or `project.json` in Nx):

| Builder | Config of entry points | Status |
|---|---|---|
| `@angular/build:library` | `exports` in the library's `package.json`; created with `ng generate entry-point <name> --project <lib>` | New in v22.3; what `ng generate library` writes now; Rolldown bundling, TypeScript incremental cache |
| `@angular/build:ng-packagr` or `@angular-devkit/build-angular:ng-packagr` | `ng-package.json` at the root and in each secondary entry point folder | Marked deprecated in `@angular/build`'s `builders.json` since v22.3, still works; `ng-packagr` 22.3.0 is still published |
| `@nx/angular:library` (Nx 24.2+), `@nx/angular:package` or `@nx/angular:ng-packagr-lite` | see [In Nx](#in-nx) | `@nx/angular:library` wraps `@angular/build:library`; the other two are deprecated with Angular 22.3+ |

Write code for the builder the project has. The move between them is a separate, proposed change (see below).

## Public API

- Everything a consumer may import goes through the entry point's `public-api.ts` (or the `entryFile` ng-packagr names). Anything not exported there is private, so it can change without a major release.
- Export the component, directive, pipe and service classes, their input types, injection tokens and provider functions (`provideX()`). Do not export internal helpers to make a test pass; test through the public surface or import by relative path inside the library.
- A change to anything exported is a public API change: removing or renaming an export, making an input required, narrowing an input type, changing a selector or a CSS custom property name. Base rule 4 applies: say what breaks and who is affected, wait for the OK, and write a changelog entry with migration steps.
- Prefer `provideX(config)` functions over NgModules with `forRoot()` for configuration, because they work with standalone bootstrap and tree-shake.
- Services declare their own providers (`@Service()` or `providedIn: 'root'`), not a module's `providers` array, so an unused service is dropped from the consumer's bundle.
- Components expose interaction through inputs and outputs, and theming through CSS custom properties, so consumers never reach into internals with `::ng-deep`.

## Entry points

Secondary entry points (`@scope/lib/button`) let consumers load only what they import and let each part depend on different peers.

Library builder (v22.3+), in the library's `package.json`:

```json
{
  "name": "@scope/lib",
  "exports": {
    ".": "./src/public-api.ts",
    "./button": "./button/src/public-api.ts"
  }
}
```

Generate a new one with `ng generate entry-point button --project lib` rather than writing the folder by hand.

ng-packagr: a folder next to the library's `package.json` with its own `ng-package.json` (it can be `{}`) and a `public-api.ts`; the import path is the folder name (`@scope/lib/button`).

Rules for both:

- One entry point per independent feature (a component family, `testing` helpers, a set of tokens). Too many entry points slow the build; one giant entry point defeats tree-shaking for some bundlers.
- An entry point imports another entry point through its package path (`@scope/lib/core`), never by relative path across folders, because the relative import would copy the code into both bundles.
- No circular imports between entry points; the build orders them topologically and fails on a cycle.
- Test helpers and component harnesses go in a `testing` entry point so they never ship in production bundles.

## Dependencies

- `@angular/*` packages, RxJS and other frameworks the consumer also uses are `peerDependencies`, with a range that matches the majors the library supports (for example `"@angular/core": "^21.0.0 || ^22.0.0"`). Listing `@angular/core` under `dependencies` can load a second copy of Angular in the consumer's app.
- `tslib` is a `dependency` when the build needs it (the library builder declares it only when used).
- Runtime helpers only the library uses are `dependencies`; keep them few, because each is a download for every consumer.
- Build tools stay in the workspace's `devDependencies`, never in the library's `package.json`.
- An `allowedNonPeerDependencies` list in `ng-package.json` is an ng-packagr check for non-peer dependencies; keep it in sync when adding one.

## Build output and compatibility

- Production builds use `"compilationMode": "partial"` (partial Ivy), which is what npm packages ship: the consumer's compiler finishes the compilation, so the library works across Angular minor versions.
- The Angular version that builds a consumer app should be the same or newer than the one used to build the library; supporting two majors means building with the older one, or testing against both.
- `README.md` and `LICENSE*` are copied by default; other files (styles, schematics, fonts) go in the builder's `assets`.
- Output goes to `dist/<lib>`; publish from there (`cd dist/<lib> && npm publish`), not from the source folder, because the source `package.json` points at `.ts` files.
- Sass shared with consumers ships as assets and is used with `@use '@scope/lib/styles' as lib;`; document the custom properties a component reads instead of asking consumers to import its internal Sass.

## Consuming the library inside the workspace

- Apps in the same workspace use TypeScript path mappings that point to the built library (`dist/<lib>`), according to the Angular docs, so the app compiles against what consumers get. Nx workspaces map to source instead; follow `working-in-nx` there.
- `ng build <lib> --watch` keeps the library output current while an app runs.
- `preserveSymlinks: true` is for libraries linked with `npm link` or similar, so the app resolves the linked package's own dependencies.

## Moving from ng-packagr to the library builder

Available from v22.3.0 as the optional `use-library-builder` migration in `@schematics/angular`: `ng update @angular/cli --name use-library-builder`. What it does, per its PR: converts entry points to the `exports` map, moves assets and style options out of `ng-package.json`, sets `compilationMode` to full for development, deletes `ng-package.json` files and the `ngPackage` key, and removes `ng-packagr` when no other target uses it.

Cost: one PR per library; the published package layout must be compared before and after (file list, `exports`, `.d.ts` output), because consumers import from it. Propose it with that cost; do not run it as part of another change. Before running it, check that every `ng-package.json` option the library uses has a place in the new builder; whether `allowedNonPeerDependencies` does is not confirmed.

## In Nx

In an Nx workspace, upgrade and convert through Nx, not `ng update` (see `working-in-nx`):

- **Version first.** Nx 24.1.x migrates Angular only to ~22.1. Nx 24.2 migrations go to 22.2 and then 22.3 in steps; the 22.2 step is skipped when a project uses webpack Module Federation or Cypress component testing older than 16.4, and the 22.3 step runs only from 22.2. So a workspace on Nx 24.1 runs `npx nx migrate 24.2.1` (then `npx nx migrate --run-migrations`) before it can use the library builder through Nx.
- **Executor.** Nx 24.2.0 adds `@nx/angular:library`, which wraps `@angular/build:library` with incremental builds and requires `outputPath`. It is absent in 24.1.1. With Angular 22.3+, `@nx/angular:package` and `@nx/angular:ng-packagr-lite` are deprecated.
- **Conversion.** `npx nx g @nx/angular:convert-to-library-executor [project]` moves the `ng-package.json` config into the target options and the `exports` map, and converts `@nx/angular:*` library executors to `@nx/angular:library` and `@angular/build:ng-packagr` to `@angular/build:library`. Without a project argument it converts every library, so pass one project per PR.
- Cost and checks are the same as above: compare the published package before and after (file list, `exports`, `.d.ts`), one library per PR.

## Checks before a release

| Check | How |
|---|---|
| Builds in production mode | `npx ng build <lib> --configuration production` |
| Public API unchanged or intended | compare `dist/<lib>/**/*.d.ts` with the previous release, or an API report tool if the project has one |
| Peer ranges cover the supported majors | read `peerDependencies` against the CI matrix |
| Package contents | `npm pack --dry-run` inside `dist/<lib>` |
| Changelog entry for every public change | `writing-changelogs` |

## Sources

Re-checked 2026-12-23: npm (`@angular/build` 22.3.2 `builders.json`, `@schematics/angular` 22.3.x migrations, `ng-packagr` 22.3.0, `@nx/angular` 24.1.1 and 24.2.1 executors, generators and migrations). Checked 2026-12-12: [Creating libraries](https://angular.dev/tools/libraries/creating-libraries) (current), [Creating libraries, v21](https://v21.angular.dev/tools/libraries/creating-libraries), [CLI v22.3.0 release notes](https://github.com/angular/angular-cli/releases/tag/v22.3.0), [use-library-builder migration PR](https://github.com/angular/angular-cli/pull/34232), [ng-packagr secondary entry points](https://github.com/ng-packagr/ng-packagr/blob/main/docs/secondary-entrypoints.md), [ng build](https://angular.dev/tools/cli/build).

Not confirmed: whether the library builder supports every ng-packagr option the project uses (for example `allowedNonPeerDependencies`).
