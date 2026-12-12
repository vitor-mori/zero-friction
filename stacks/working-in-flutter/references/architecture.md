# Flutter app architecture (official guide)

## Contents

- Layers and who talks to whom
- Recommendation strength
- Folder layout (Compass case study)
- View models and commands
- Result instead of throwing
- Dependency injection and navigation
- When the project does it differently

Source: docs.flutter.dev/app-architecture (guide, recommendations, design patterns, case study), checked 2026-12-12. The docs call these "guidelines, not steadfast rules".

## Layers and who talks to whom

| Piece | Job | Knows about |
| --- | --- | --- |
| View (widget, usually a screen) | Renders what the view model gives it; only show/hide conditions, animation, layout from device info, simple routing | its one view model |
| View model (`ChangeNotifier` in the docs) | Turns repository data into UI state, keeps view state, exposes commands | repositories (and use cases if any) |
| Repository | Source of truth for one kind of data: caching, retry, refresh, error handling; outputs domain models | services; never other repositories |
| Service | Stateless wrapper around one external source (REST endpoint, platform API, file) returning `Future`/`Stream` | nothing above it |
| Use case (optional domain layer) | Logic that merges several repositories or is reused by several view models | repositories |

Views and view models are one-to-one; view models and repositories many-to-many. Data flows up (service → repository → view model → view); user events flow down through commands. Add use cases only when logic is complex or duplicated; the docs say they add overhead in most apps.

## Recommendation strength

Strongly recommended: separate data and UI layers, repository pattern, MVVM in the UI layer, no logic in widgets, unidirectional data flow, immutable data models, dependency injection, abstract repository classes (swap implementations per environment and in tests), test each layer separately and together, fakes for tests.

Recommended: commands for user events, `freezed` or `built_value` for models (cost: code-generation time), `go_router` for navigation (fits about 90% of apps), names by role (`HomeViewModel`, `HomeScreen`, `UserRepository`, `ClientApiService`).

Conditional: `ChangeNotifier`/`Listenable` (state management is "largely a matter of preference"), a domain layer, separate API and domain models (worth it in large apps).

## Folder layout (Compass case study)

```
lib/
  ui/
    core/ui/        shared widgets (not a folder named widgets/, to avoid clashing with the SDK)
    core/themes/
    <feature>/view_models/<feature>_view_model.dart
    <feature>/widgets/<feature>_screen.dart
  domain/models/    types shared by data and ui
  data/repositories/
  data/services/
  data/model/       API models
  config/  routing/  utils/
  main.dart  main_development.dart  main_staging.dart
test/               mirrors lib/
testing/            fakes and test models (a non-shipped version of the app)
```

UI is grouped by feature (one view, one view model each); data by type (shared across features).

## View models and commands

A command wraps one view model action and exposes its own state, so a screen with load, save and delete does not need three hand-rolled flags.

```dart
class BookingViewModel extends ChangeNotifier {
  BookingViewModel({required BookingRepository repository})
      : _repository = repository {
    load = Command0(_load)..execute();
    delete = Command1(_delete);
  }

  final BookingRepository _repository;
  late final Command0<void> load;
  late final Command1<void, String> delete;

  List<Booking> _bookings = const [];
  List<Booking> get bookings => _bookings;

  Future<Result<void>> _load() async { /* call repository, set _bookings, notifyListeners() */ }
  Future<Result<void>> _delete(String id) async { /* ... */ }
}
```

- `Command0<T>` takes no argument (`execute()`), `Command1<T, A>` one (`execute(arg)`). Both extend `ChangeNotifier` and expose `running`, `completed`, `error`, `result`, `clearResult()`.
- `execute()` ignores calls while `running`, which prevents double taps.
- The view listens with `ListenableBuilder(listenable: viewModel.load, ...)` to show progress and errors.
- One-off effects (snackbar, navigation): add a listener in `initState`, remove it in `dispose`, and call `clearResult()` before showing, so the effect does not repeat on the next notification.
- The `Command` class is copied from the Compass sample, not shipped in the SDK. `command_it` on pub.dev is a packaged alternative the docs mention.

## Result instead of throwing

Repositories and commands return `Result<T>` (`Ok` / `Error`) rather than throwing across layers, so every caller handles failure explicitly and `switch` on the sealed type is exhaustive. Like `Command`, the `Result` class comes from the sample code.

## Dependency injection and navigation

The docs recommend `package:provider` to inject services and repositories at the top of the app (`MultiProvider`) and create view models where routes are built, passing repositories in through the constructor. Global singletons make tests share state, which is why DI is "strongly recommended". `go_router` builds the view and its view model per route.

## When the project does it differently

Riverpod, Bloc, GetIt or another structure are valid choices. Follow them: the layering ideas (no I/O in widgets, one source of truth per data type, immutable models, fakes in tests) carry over to any of them. Moving a feature to MVVM + commands is a refactor to propose with its cost (new base classes, test rewrites), not something to start inside an unrelated task.
