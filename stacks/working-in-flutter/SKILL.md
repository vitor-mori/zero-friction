---
name: working-in-flutter
description: Guides writing and checking Flutter apps and packages in Dart (Flutter 3.50, Dart 3.14) - the official app architecture (views, view models, repositories, services, commands), immutable models, const widgets, keys and rebuild cost, accessibility, theming with ThemeExtension tokens, the material_ui and cupertino_ui package split, hot reload and build modes, Gradle and Xcode build time, pub workspaces and Melos, flutter test with --plain-name, golden and integration tests, dart analyze, flutter_lints, dart format and dart fix, Widgetbook or the Widget Previewer, and the Dart and Flutter MCP server. Use when the task touches .dart files, pubspec.yaml, analysis_options.yaml, widgets, view models, slow flutter builds, failing widget tests or analyzer errors. Not for CI time and cost (tuning-pipelines), workspace-wide build caching outside Dart (speeding-up-builds), writing workshop stories in general (writing-stories), or Java or Kotlin backends (working-in-spring-boot).
---

# Working in Flutter

Flutter 3.50 with Dart 3.14 is the current stable line (released 2026-11-11; patch releases 3.50.x follow, so read `flutter --version`). Follow the tools and patterns the project already uses; everything below that the project does not follow yet is a suggestion with its cost, not a migration to start on your own (base rule 3).

## Current good practice

- **Read the SDK floor first.** The `environment: sdk:` lower bound in `pubspec.yaml` sets the language version, and with it which syntax is allowed and how `dart format` lays code out. Dot shorthands need 3.10, private named parameters 3.12, primary constructors 3.13; using them below the floor is a compile error.
- **Check how the project imports Material and Cupertino.** Flutter 3.50 deprecates the bundled `package:flutter/material.dart` and `cupertino.dart` in favour of the `material_ui` and `cupertino_ui` packages (available since 3.47). Write new code with the import the project already uses. Migrating is one command (`dart fix --apply --code=migrate_design_widgets`) but dependencies that still use the old types can break at runtime, so offer it as its own change.
- **Layers: UI (view + view model) and data (repositories + services).** Views hold no business logic, view models turn repository data into UI state and expose commands, repositories are the source of truth, services are stateless wrappers around APIs. This is the official guidance and keeps widgets testable without a device. Details, folder layout and the command pattern: [references/architecture.md](references/architecture.md).
- **State management:** the docs prescribe no package. `ChangeNotifier` + `ListenableBuilder` and `provider` for injection are what the official guide uses; keep the project's choice (Riverpod, Bloc and others are fine) and do not mix a second one into a feature.
- **Sound null safety is the only mode in Dart 3.** Prefer non-nullable types and `late final` only when initialization order is guaranteed; a `!` is a runtime crash waiting to happen, so pattern-match or check instead.
- **Immutable data models** (`final` fields, `copyWith`, value equality). Changes then happen only in the data layer. `freezed` or `built_value` generate this, at the cost of `build_runner` time on large model sets.
- **Small widgets, not helper methods.** A `StatelessWidget` gets its own element and can be `const`; a `_buildX()` method rebuilds with its parent. Split `build()` by what changes together.
- **`const` constructors and `const` instances** wherever inputs are compile-time constant, so Flutter skips rebuilding those subtrees. The `prefer_const_constructors` family in `flutter_lints` points them out.
- **Keys only where identity matters:** `ValueKey(item.id)` on items of a list that reorders, inserts or removes, so state follows the item, not the slot. A `GlobalKey` is expensive and couples widgets; reach for it last.
- **Keep `build()` cheap and `setState` low.** No I/O, parsing or object graphs in `build()`; lazy `ListView.builder` for long lists; pass static subtrees as `child` to `AnimatedBuilder`; avoid `Opacity`, clipping and `saveLayer` in animations; do not override `operator ==` on widgets.
- **Accessibility** (the rules and levels are owned by `making-uis-accessible`). In Flutter: a `Semantics` label (or `tooltip`) on every icon-only control, layouts that survive large text scaling, and tap targets of 48x48 logical pixels, which is the Android and Material guideline that `androidTapTargetGuideline` checks (iOS asks for 44x44); WCAG 2.2's floor is lower, 24x24 (success criterion 2.5.8), so 48 is the platform target, not the legal minimum. Guideline matchers in widget tests catch regressions: see [references/testing.md](references/testing.md).
- **Theming with tokens:** colours from `ColorScheme` (often `ColorScheme.fromSeed`) and text from `TextTheme`; brand tokens that do not fit there (semantic colours, spacing, radii) go in a `ThemeExtension<T>` subclass with `copyWith` and `lerp`, registered in `ThemeData(extensions: [...])` and read with `Theme.of(context).extension<AppTokens>()!`. Widgets then never hard-code a colour, and light/dark switches animate. When tokens come from a design tool, generate the extension from the tokens file instead of editing it by hand.

## Fast builds

- **Inner loop:** hot reload (`r` in `flutter run`, the IDE save) keeps state; hot restart reruns `main()` and resets state. Changes to `main()`, `initState()`, global or static initializers, generic type declarations, enum↔class swaps and native code need a restart or a full rebuild, so check that before calling a change "not working".
- **Build modes:** debug for hot reload, `--profile` on a real device to measure performance (not available on emulators or simulators), `--release` to ship. Debug-mode frame times mislead.
- **Pub:** one shared cache (`PUB_CACHE`, default `~/.pub-cache`); `flutter pub get --offline` uses it without network; `--enforce-lockfile` for reproducible CI installs.
- **Monorepo:** pub workspaces (Dart 3.6+) give one `pubspec.lock` and one resolution for all packages; Melos 7+ builds on them and adds scripts and changed-only filters (`--diff`).
- **Native side:** Gradle's build cache, configuration cache and parallel flags, and Swift Package Manager over CocoaPods, cut most of the cold-build time. Measure before changing.

Measuring, the flags that matter for `flutter build`, and the Gradle/Xcode details: [references/builds.md](references/builds.md). CI side: `tuning-pipelines`.

## Tests

`flutter test` runs unit and widget tests (files ending in `_test.dart` under `test/`); `integration_test/` runs on a device or desktop. Fast feedback: run the changed file (`flutter test test/foo_test.dart`), then narrow with `--plain-name "group or test name"`; run the whole suite only before handing over. Write fakes, not mocks, for repositories and services. Goldens, accessibility matchers, coverage and workspace runs: [references/testing.md](references/testing.md).

## Lint and format

- **`dart format`** is the formatter; with a language version of 3.7 or later it uses the "tall" style and adds or removes trailing commas itself. A big diff after an SDK bump is that change, not a bug: put it in its own commit. Options live in `analysis_options.yaml` under `formatter:` (`page_width`, `trailing_commas: preserve` from 3.8).
- **`flutter_lints`** (built on `package:lints` recommended) is the baseline, via `include: package:flutter_lints/flutter.yaml`. Stricter options are a suggestion: `analyzer: language: strict-casts / strict-inference / strict-raw-types`, each adding findings to fix.
- **`dart analyze`** fails on errors and warnings; add `--fatal-infos` when the project treats lints as blocking. **`dart fix --dry-run`** then **`--apply`** (optionally `--code=<lint>`) applies lint fixes and the data-driven migrations packages ship.
- **`dart migrate`** (new in 3.14) bumps the SDK constraint one minor version at a time with its fixes; run `--dry-run` first and treat the bump as a separate change.

## Verification commands

| Purpose | Command (config key) |
| --- | --- |
| Format one file | `dart format {file}` (`formatFile`) |
| Analyze one file | `dart analyze {file}` (`lintFile`) |
| Analyze the package | `dart analyze --fatal-infos` (`affectedChecks`) |
| Formatting is clean | `dart format --output=none --set-exit-if-changed .` (`affectedChecks`) |
| Tests for the change | `flutter test` (`affectedTests`; runs the package's `test/` folder, see below) |
| Everything (`fullCheck`, one named item each; run every item and report each by `name`) | `format`: `dart format --output=none --set-exit-if-changed .`; `analyze`: `dart analyze --fatal-infos`; `test`: `flutter test` |

`affectedTests` gets every changed file in `{files}`: `lib/` sources, `pubspec.yaml`, assets. `flutter test` loads each path it is given as a test, so `flutter test {files}` fails on a source file. Run the package's `test/` folder instead (no `{files}`). When that is too slow, the agent runs the matching tests by hand: `lib/src/booking/booking_view_model.dart` maps to `test/src/booking/booking_view_model_test.dart` when the project mirrors `lib/` under `test/` (check two files first), plus every changed `_test.dart` file.

In a workspace, run analyze and test from the package that changed (or `melos exec --diff=<base>` when Melos is set up). Drop `--fatal-infos` if the project's CI does not use it.

## Official MCP server

The Dart and Flutter MCP server (`dart_mcp_server` 1.x, now released on pub.dev instead of inside the SDK; still started with `dart mcp-server`, needs Dart 3.9+; the docs no longer call it experimental) gives analyzer errors and fixes, symbol resolution with docs, pub.dev search and `pubspec.yaml` edits, test runs, formatting, and inspection of a running app (with `flutter_driver` enabled). Install: `claude mcp add --transport stdio dart -- dart mcp-server`. The docs prefer the official Claude Code plugin, which bundles the server and agent skills: `claude plugin install dart-and-flutter@anthropic-plugin-directory`, after uninstalling the older `dart-flutter@dart-flutter` plugin and removing its marketplace. Claude Code does not load the plugin's rules by itself, so copy them into the project's `CLAUDE.md`. No cost; it runs locally over stdio. Running-app tools need `enableFlutterDriverExtension()`, which drops real keyboard input, so keep it behind a `--dart-define`.

## Component workshop

Two options; keep the one the project has. **Widget Previewer** (official, stable since 3.47): `@Preview` on top-level functions, static methods or no-argument constructors, `flutter widget-preview start` or the IDE panel; no native plugins or `dart:io`. **Widgetbook** (third-party, open source, optional paid Cloud): a separate app with `@UseCase` annotations, knobs and addons, generated with `build_runner`. Story-writing rules: `writing-stories`.

## This project

- Pattern files: <!-- setup: two or three files that show the project's pattern (a screen, its view model, a repository) -->
- Commands: <!-- setup: the project's commands -->
- Deviations: <!-- setup: where the project differs (state package, flutter/material imports, no view models, Melos or not, custom lints) -->

## Examples

1. **"Add a delete button to the booking screen."** Acceptance: the view calls a `Command` (or the project's equivalent) on the view model, the view model calls the repository, no repository or HTTP call appears in the widget, a widget test with a fake repository covers running and error states, and `flutter test test/ui/booking/...` passes.
2. **"Our brand success colour is hard-coded in ten widgets."** Acceptance: one `ThemeExtension` with `copyWith` and `lerp` holds the token, is registered in light and dark `ThemeData`, the widgets read it via `Theme.of(context).extension<...>()`, and `dart analyze` is clean.
3. **"Upgrade to Flutter 3.50."** Acceptance: the agent reports the deprecation of bundled Material/Cupertino and the formatter changes tied to the language version, proposes the import migration and the SDK bump (`dart migrate --dry-run`) as separate changes with their cost, and edits nothing before the yes.

## Maintenance

- Sources, checked 2026-12-12; re-checked 2026-12-23: Flutter 3.50.0 (2026-11-11, Dart 3.14.0), the material/cupertino deprecation and its `dart fix` code, AGP 9.1.1 minimum, flutter_lints 6.0.0, Melos 8.11.1, release patches and the MCP server:
  - [Flutter releases (linux)](https://storage.googleapis.com/flutter_infra_release/releases/releases_linux.json): latest stable patch 3.50.4 with Dart 3.14.4 (2026-12-21); Dart stable SDK 3.14.5 (2026-12-22)
  - [What's new in the docs (3.50)](https://docs.flutter.dev/release/whats-new) and [Flutter 3.50.0 release notes](https://docs.flutter.dev/release/release-notes/release-notes-3.50.0)
  - [Announcing Dart 3.14](https://dart.dev/blog/announcing-dart-3-14) and [Dart language evolution](https://dart.dev/resources/language/evolution)
  - [Migrate to material_ui and cupertino_ui](https://docs.flutter.dev/release/breaking-changes/material-ui-and-cupertino-ui)
  - [Architecture guide](https://docs.flutter.dev/app-architecture/guide), [recommendations](https://docs.flutter.dev/app-architecture/recommendations), [command pattern](https://docs.flutter.dev/app-architecture/design-patterns/command), [case study](https://docs.flutter.dev/app-architecture/case-study)
  - [State management options](https://docs.flutter.dev/data-and-backend/state-mgmt/options)
  - [Performance best practices](https://docs.flutter.dev/perf/best-practices), [DevTools performance view](https://docs.flutter.dev/tools/devtools/performance)
  - [Accessibility](https://docs.flutter.dev/ui/accessibility), [WCAG 2.2 target size minimum (2.5.8)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [meetsGuideline](https://api.flutter.dev/flutter/flutter_test/meetsGuideline.html)
  - [Themes](https://docs.flutter.dev/cookbook/design/themes), [ThemeExtension](https://api.flutter.dev/flutter/material/ThemeExtension-class.html)
  - [Hot reload](https://docs.flutter.dev/tools/hot-reload), [build modes](https://docs.flutter.dev/testing/build-modes)
  - [dart format](https://dart.dev/tools/dart-format), [analysis options](https://dart.dev/tools/analysis), [dart analyze](https://dart.dev/tools/dart-analyze), [dart fix](https://dart.dev/tools/dart-fix), [flutter_lints](https://pub.dev/packages/flutter_lints)
  - [Get started developing with AI](https://docs.flutter.dev/ai/get-started) (updated 2026-12-09; the old `/ai/mcp-server` page now serves it), [dart_mcp_server changelog](https://pub.dev/packages/dart_mcp_server/changelog) (1.2.2), [agent skills and plugin](https://docs.flutter.dev/ai/agent-skills)
  - [Widget Previewer](https://docs.flutter.dev/tools/widget-previewer), [Widgetbook quick start](https://docs.widgetbook.io/quick-start)
- Known limits: the latest 3.50.x patch comes from Flutter's release manifest, not a docs page. The MCP server's source README on GitHub could not be fetched (robots), so its full tool list is from the docs page only. `flutter_lints` 6.0.0 was the latest version shown. `ThemeData.extensions` and `Theme.of(context).extension<T>()` are from the API, not from the theming cookbook, which does not cover them. Not confirmed on an official page read: the default `--coverage` output path, `--name`/`--tags` under `flutter test` (documented for `dart test`), and the `--dart-define-from-file`, `--flavor` and `--target-platform` build flags; check `flutter <command> --help`. Gradle keys are from docs.gradle.org (Gradle 9.9 docs), not from a Flutter page.
- On a Flutter or Dart major or minor release: re-check the Material/Cupertino split (removal date not announced yet), language features tied to the SDK floor, formatter changes, the MCP server command and the minimum AGP/Xcode versions.
