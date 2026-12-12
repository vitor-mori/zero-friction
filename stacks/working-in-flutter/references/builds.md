# Fast Flutter builds (local)

## Contents

- Measure first
- Inner loop
- Pub and code generation
- Android (Gradle)
- iOS and macOS (Xcode)
- flutter build flags that matter
- Monorepo: pub workspaces and Melos

## Measure first

- Wall time of the slow command: `time flutter build apk --debug`, `time flutter test`.
- Cold versus warm: run twice. If only the first run is slow, caching works and the cost is setup (pub get, Gradle configuration, pods). If every run is slow, look at code generation or the native build.
- `flutter run -v` / `flutter build ... -v` prints each step with timings, enough to see whether Dart, Gradle or Xcode dominates.
- Gradle: a Build Scan or profile report from Gradle shows configuration versus task time. Xcode: the build timeline in the report navigator.
- App size (not build time, but often asked together): `flutter build apk --analyze-size` (also `appbundle`, `ios`, `linux`, `macos`, `windows`), then `dart devtools` → App size tool.

## Inner loop

| Action | State | Reruns `main()`/`initState()` | Native code |
| --- | --- | --- | --- |
| Hot reload (`r`, IDE save) | kept | no | not rebuilt |
| Hot restart | lost | yes | not rebuilt |
| Full restart (stop and run) | lost | yes | rebuilt |

Hot reload works only in debug mode, now also on web. It does not apply changes to `main()`, `initState()`, global/static initializers (use `const` or a getter instead), generic type parameters, enum↔class conversions or native code. Widget Previewer gives an even shorter loop for single widgets and caches its builds in `.widget_preview/`.

`flutter clean` deletes `build/` and `.dart_tool/`; every later build is cold. Use it to fix a broken state, not as a habit.

## Pub and code generation

- One system cache shared by all projects (`PUB_CACHE`, default `~/.pub-cache` on macOS and Linux). Since Dart 3.14, warm-cache resolution sends conditional requests (ETag), so repeated `pub get` downloads less.
- `flutter pub get --offline` resolves from the cache without network; `--enforce-lockfile` fails when `pubspec.lock` does not match `pubspec.yaml` (use it in CI).
- `build_runner` (freezed, json_serializable, Widgetbook, mocks) is often the slowest Dart step. Keep `dart run build_runner watch` running in a session instead of repeated `build`, and scope generators in `build.yaml` to the folders that need them. Moving models off code generation is a trade-off (hand-written equality, `copyWith`) to propose, not to do unasked.

## Android (Gradle)

In `android/gradle.properties`:

```properties
org.gradle.caching=true              # build cache: reuse task outputs
org.gradle.configuration-cache=true  # skip configuration on repeat builds
org.gradle.parallel=true             # independent subprojects in parallel
org.gradle.jvmargs=-Xmx4G            # default heap (512 MB) is too small for most apps
```

The daemon is on by default; check nothing turns it off. Configuration cache can fail with older plugins; turn it on, run a build, and turn it off again if a plugin is incompatible. Flutter 3.50 needs AGP 9.1.1 or later, and its templates use the built-in Kotlin support (migration guide on docs.flutter.dev). For day-to-day work build one ABI: `flutter run` already targets the connected device; `flutter build apk --target-platform android-arm64` (flag name: confirm with `flutter build apk -h`) avoids building all ABIs.

## iOS and macOS (Xcode)

- Swift Package Manager is the direction Flutter takes (3.50 warns when it is disabled); fewer CocoaPods means a shorter `pod install` step. Turning it on is a project change with plugin compatibility to check.
- Keep Xcode's DerivedData between builds; deleting it makes the next build cold.
- Build for the simulator or one device in debug during development; archive (`flutter build ipa`) only for release checks.

## flutter build flags that matter

| Flag | Why |
| --- | --- |
| `--debug` / `--profile` / `--release` | profile for performance measurement on a real device; release to ship |
| `--obfuscate --split-debug-info=<dir>` | release only, not web; smaller binary; keep the symbols to read crash stack traces |
| `--dart-define=KEY=value` / `--dart-define-from-file=<file>` | build-time config; secrets do not belong in the app either way |
| `--flavor <name>` with `-t lib/main_<env>.dart` | environments, matching the `main_development.dart` / `main_staging.dart` pattern |
| `--analyze-size` | size breakdown for DevTools |
| `--web-content-hash`, `--source-maps`, `--no-deprecated-js-interop` | web: cache-busting file names, debugging, and rejecting `dart:html`/`package:js` before they are removed |

## Monorepo: pub workspaces and Melos

- **Pub workspaces** (Dart 3.6+): the root `pubspec.yaml` lists members under `workspace:` (globs such as `packages/*` from Dart 3.11); each member sets `resolution: workspace`. One `pubspec.lock` and one `.dart_tool/package_config.json` at the root, so one `pub get` resolves everything and the analyzer runs one context. Limits: one version per package across the whole repo; `dependency_overrides` go in the root pubspec. `dart pub workspace list` shows the members.
- **Melos** (third-party, 8.x as of Sept 2026): from 7.0 it builds on pub workspaces and its config moved from `melos.yaml` into the root `pubspec.yaml`. It adds scripts, `melos exec` across packages and filters such as `--diff=<ref>` to act only on changed packages, plus versioning and changelogs.
- Without either, each package resolves separately and path dependencies drift. Moving to a workspace is a repo-wide change (SDK floor 3.6 everywhere, one lockfile) to propose with its cost.
- Widget Previewer in the IDE works inside one project or one pub workspace.
