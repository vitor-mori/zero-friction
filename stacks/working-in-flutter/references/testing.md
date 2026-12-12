# Testing Flutter code

## Contents

- Which kind of test
- Running only what changed
- Widget tests
- Fakes
- Golden tests
- Accessibility checks
- Integration tests
- Coverage
- Workspaces and Melos

## Which kind of test

| Kind | Tests | Speed | Where |
| --- | --- | --- | --- |
| Unit | a function, class, view model, repository | fast | `test/`, `package:test` or `flutter_test` |
| Widget | one widget or screen in a simulated environment | fast | `test/`, `testWidgets` from `flutter_test` |
| Integration | the app or a large flow on a device, emulator or desktop | slow | `integration_test/` |

The docs suggest many unit and widget tests and enough integration tests for the important flows. Per the architecture guide: unit-test every service, repository and view model method; widget-test views, especially routing and dependency injection.

## Running only what changed

```bash
flutter test test/ui/booking/booking_screen_test.dart          # one file
flutter test --plain-name "BookingViewModel delete"            # by group or test name, plain text
flutter test test/ui/booking/                                  # one folder
flutter test --help                                            # all flags for your SDK
```

`--plain-name` matches the full description (group plus test name). `package:test` also supports `--name` / `-n` (regex), `--tags` / `-t`, `--exclude-tags` / `-x` and `path/to/file_test.dart?line=N`; check `flutter test --help` before relying on one in `flutter test`. Test files must end in `_test.dart`.

## Widget tests

```dart
testWidgets('shows progress while loading', (tester) async {
  final viewModel = BookingViewModel(repository: FakeBookingRepository());
  await tester.pumpWidget(MaterialApp(home: BookingScreen(viewModel: viewModel)));
  expect(find.byType(CircularProgressIndicator), findsOneWidget);
  await tester.pumpAndSettle();
  expect(find.text('Lisbon'), findsOneWidget);
});
```

- `pump()` advances one frame; `pumpAndSettle()` waits until animations stop (it times out on infinite animations such as a looping spinner, so use `pump(duration)` there).
- Find by `Key` for controls the test drives (`find.byKey(const ValueKey('delete'))`), by text or semantics label for what the user sees.
- Wrap the widget in the same app shell the project uses (theme, localizations, providers) through one helper in `testing/`, so tests do not drift from the app.

## Fakes

Fakes implement the abstract repository or service with in-memory data and inputs you control. The docs prefer them over mocks because they test inputs and outputs, not call sequences. Keep them in `testing/fakes/` so unit, widget and integration tests share them.

## Golden tests

```dart
await expectLater(find.byType(BookingCard), matchesGoldenFile('goldens/booking_card.png'));
```

- Create or refresh references with `flutter test --update-goldens <file>`; review the image diff before committing.
- Text renders with the Ahem font (boxes) unless the test loads real fonts, and images differ across operating systems and Flutter versions. Generate and compare goldens on one platform (usually the CI image), and expect to regenerate after an SDK upgrade.
- Goldens catch visual drift but are brittle; keep them for design-system components, not every screen.

## Accessibility checks

```dart
testWidgets('booking screen meets a11y guidelines', (tester) async {
  final handle = tester.ensureSemantics();
  await tester.pumpWidget(const App());
  await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
  await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
  await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
  await expectLater(tester, meetsGuideline(textContrastGuideline));
  handle.dispose();
});
```

They do not replace a manual pass with TalkBack and VoiceOver and a check at large text scale.

## Integration tests

Setup: `flutter pub add "dev:integration_test:{sdk: flutter}"`, then call `IntegrationTestWidgetsFlutterBinding.ensureInitialized()` at the start of `main()` in each file under `integration_test/`.

```bash
flutter test integration_test/app_test.dart -d <device-id>
flutter test integration_test -d linux -r github        # in CI, wrapped in xvfb-run
flutter drive --driver=test_driver/integration_test.dart \
  --target=integration_test/app_test.dart -d chrome     # web, needs chromedriver on port 4444
```

`integration_test` cannot touch native UI such as permission dialogs; the docs point to `patrol` for that.

## Coverage

`flutter test --coverage` writes an LCOV report (by default `coverage/lcov.info`; confirm with `flutter test --help`). Use it to find untested view model and repository branches, not as a gate on its own.

## Workspaces and Melos

In a pub workspace, run `flutter test` inside the package that changed; Dart-only packages use `dart test`. With Melos, `melos exec --diff=<base> -- flutter test` limits the run to packages changed since a commit (check the filter names in your Melos version).
