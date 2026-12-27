# Angular patterns

## Contents

- [Version map](#version-map)
- [Components](#components)
- [State with signals](#state-with-signals)
- [Change detection](#change-detection)
- [Templates](#templates)
- [Services and injection](#services-and-injection)
- [Data loading](#data-loading)
- [Forms](#forms)
- [Defer, SSR and hydration](#defer-ssr-and-hydration)
- [Accessibility](#accessibility)
- [Styling](#styling)
- [Migrations and their cost](#migrations-and-their-cost)
- [Sources](#sources)

## Version map

Use only what the project's `@angular/core` major supports.

| Feature | Available | Default or stable |
|---|---|---|
| Standalone by default (no `standalone: true`) | v19 | v20 |
| `input()`, `output()`, `model()`, signal queries | v17–v18 | stable v19 |
| `@if` / `@for` / `@switch` / `@defer` | v17 | stable |
| Zoneless (`provideZonelessChangeDetection()`) | v20 opt-in | default for new apps v21 |
| OnPush as the default strategy, `Eager` replaces `Default` | | v22 |
| `resource`, `httpResource` | experimental v19–v20 | stable v22 |
| Signal Forms | experimental v21 | stable v22 |
| Angular Aria | developer preview v21 | stable v22 |
| `@Service()`, `injectAsync()` | v22 | |
| Spread, arrow functions, multiple `@case`, `@default never;` in templates | v22 | |
| Vitest through `@angular/build:unit-test` | v20 experimental | default v21 |
| `@boundary` error boundaries | v22.2 developer preview | |
| `@angular/build:library` builder | v22.3 | ng-packagr builder deprecated v22.3 |

## Components

```ts
import { Component, computed, input, model, output } from '@angular/core';

@Component({
  selector: 'app-quantity',
  template: `
    <button type="button" (click)="value.set(value() - 1)" [disabled]="atMin()" aria-label="Decrease">-</button>
    <span>{{ value() }}</span>
    <button type="button" (click)="value.set(value() + 1)" aria-label="Increase">+</button>
  `,
})
export class Quantity {
  readonly min = input(0);
  readonly value = model.required<number>();
  readonly changed = output<number>();
  protected readonly atMin = computed(() => this.value() <= this.min());
}
```

- Inputs are read as functions (`this.min()`); `input.required<T>()` makes the binding mandatory at compile time; `transform` and `alias` are options of `input()`.
- `output()` returns an `OutputEmitterRef`; `emit()` works as before, and `outputFromObservable()` bridges an RxJS stream.
- Queries: `viewChild(Ref)`, `viewChild.required(Ref)`, `viewChildren()`, `contentChild()`, `contentChildren()` return signals, so `computed()` and `effect()` can use them without lifecycle hooks.
- `host: { '[class.active]': 'active()', '(keydown.enter)': 'select()' }` instead of `@HostBinding` / `@HostListener`.
- Keep components small and presentational where possible; inline templates for small ones; `templateUrl`/`styleUrl` paths are relative to the component file.
- Class names without the `Component` suffix are what `ng generate` writes since v20; follow the project's existing naming.

## State with signals

- `signal()` for writable state, `computed()` for derived values, `linkedSignal()` for a value that resets when its source changes (a selected item when the list changes).
- Update with `set()` or `update()`; never mutate the object inside a signal, because the equality check will not see the change.
- `effect()` is for side effects that leave Angular (logging, `localStorage`, a third-party widget), not for copying one signal into another; that is `computed()` or `linkedSignal()`.
- RxJS still fits event streams; bridge with `toSignal()` and `toObservable()` from `@angular/core/rxjs-interop`.

## Change detection

- v21+ new apps: zoneless by default; nothing to add. Check that `provideZoneChangeDetection()` is not overriding it.
- v20 apps: `provideZonelessChangeDetection()` at bootstrap, then remove `zone.js` from `polyfills` in the `build` and `test` targets and uninstall it.
- Zoneless needs a notification to refresh: a signal read by the template changing, a bound event listener, `markForCheck()` (the async pipe calls it), `ComponentRef.setInput`. `setTimeout` or a third-party callback that changes a plain field will not refresh the view; make it a signal.
- `NgZone.onStable`, `onMicrotaskEmpty` and `isStable` never emit in zoneless; use `afterNextRender` / `afterEveryRender`.
- Reactive forms value changes do not schedule change detection by themselves in zoneless; read them through `toSignal()` or move to Signal Forms.
- OnPush: default for new components in v22 (`ChangeDetectionStrategy.Eager` is the old behaviour). In older code, set `changeDetection: ChangeDetectionStrategy.OnPush` explicitly on new components; it is the recommended step toward zoneless.

## Templates

```html
@if (user(); as u) {
  <app-avatar [src]="u.photo" [alt]="u.name" />
} @else {
  <p>Not signed in</p>
}

@for (item of items(); track item.id) {
  <li>{{ item.label }}</li>
} @empty {
  <li>No items</li>
}

@switch (status()) {
  @case ('draft')
  @case ('review') { <span>In progress</span> }
  @case ('done') { <span>Done</span> }
  @default never;
}
```

- `track` uses a stable id; `$index` only for static lists, because it recreates rows when items move.
- `@let total = price() * qty();` declares a template variable.
- Self-closing tags for components without content (`<app-avatar />`).
- v22 allows short arrow functions, spread and comments inside tags; keep logic in `computed()` anyway, because templates are hard to test.
- `NgOptimizedImage` (`ngSrc`) for static images, not for base64 inline images.

Error boundaries (v22.2, developer preview) catch errors thrown while a block renders:

```html
@boundary {
  <app-orders-chart [data]="orders()" />
} @error (let err) {
  <p>The chart failed to load.</p>
}
```

- Several `@error … when <condition>` blocks pick a fallback by error; `$reset` in the `@error` block retries the content (check its exact call form on the API page or with the MCP's `search_documentation` before writing a retry button).
- Errors thrown by projected `<ng-content>` are not caught by the boundary around it.
- Developer preview: offer it with that cost (the API can still change in a minor) rather than adding it to every screen.

## Services and injection

```ts
import { Service, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';

@Service()                       // v22: same as @Injectable({ providedIn: 'root' })
export class OrdersApi {
  private readonly http = inject(HttpClient);
}
```

- `@Service({ autoProvided: false })` replaces a bare `@Injectable()` that is listed in a `providers` array.
- `@Injectable` stays for advanced options or constructor injection.
- `injectAsync(() => import('./heavy.service').then(m => m.Heavy))` (v22) code-splits a service that is needed late; it requires an auto-provided service.
- `inject()` works in field initializers, constructors, factory functions and `runInInjectionContext`.

## Data loading

```ts
readonly userId = input.required<string>();
readonly user = httpResource<User>(() => `/api/users/${this.userId()}`);
```

```html
@if (user.hasValue()) { <app-user [user]="user.value()" /> }
@else if (user.error()) { <p role="alert">Could not load the user.</p> }
@else if (user.isLoading()) { <app-spinner /> }
```

- The request reruns when a signal in the URL function changes; returning `undefined` skips the request.
- `parse` (for example a Zod or Valibot schema) validates the response and types `value()`.
- `resource({ params, loader })` for non-HTTP async work; the loader receives `abortSignal` and the request aborts when params change. `chain()` in the params context expresses a dependency on another resource (v22). `reload()` refetches; `status()` is `idle`, `loading`, `reloading`, `resolved`, `error` or `local`.
- For SSR, do not set `id` on resources that load data specific to the signed-in user, because cached server responses would leak between users.
- POST, PUT and DELETE stay on `HttpClient`, because a resource re-runs on signal changes and a mutation must run exactly once.

## Forms

Signal Forms (v22 stable):

```ts
import { email, form, FormField, required } from '@angular/forms/signals';

readonly login = signal({ email: '', password: '' });
readonly loginForm = form(this.login, (p) => {
  required(p.email, { message: 'Email is required' });
  email(p.email);
  required(p.password);
});
```

```html
<form (submit)="onSubmit($event)">
  <label for="email">Email</label>
  <input id="email" type="email" [formField]="loginForm.email" />
  @if (loginForm.email().touched() && loginForm.email().invalid()) {
    @for (error of loginForm.email().errors(); track error) { <p>{{ error.message }}</p> }
  }
</form>
```

- The model is a plain signal; the form reads and writes it, so there is no separate value copy.
- Typed reactive forms (`FormGroup<T>`, `NonNullableFormBuilder`) remain supported; in an existing reactive form, keep the system the form already uses.
- In v21 Signal Forms are experimental: suggest them only with that cost stated.

## Defer, SSR and hydration

```html
@defer (on viewport; prefetch on idle) {
  <app-comments [postId]="id()" />
} @placeholder {
  <div class="comments-skeleton"></div>
} @loading (minimum 300ms) {
  <app-spinner />
} @error {
  <p>Comments could not load.</p>
}
```

- Triggers: `on idle` (default), `viewport`, `interaction`, `hover`, `immediate`, `timer(…)`, `when <condition>`; several separated by `;` act as OR.
- The deferred component must be standalone and not used outside `@defer` in the same file; otherwise it is bundled eagerly and nothing is saved.
- SSR renders `@placeholder` by default. With hydration, `provideClientHydration()` enables incremental hydration by default since v22 (`withNoIncrementalHydration()` turns it off); add `hydrate on interaction` (or `viewport`, `idle`, `never`, `when`) so the server renders the main content and the client hydrates it later.
- Server-safe code: no `window`, `document` or `localStorage` at construction; use `afterNextRender` for browser-only work and `PendingTasks` for async work the server must wait for.

## Accessibility

- Native elements first: `<button type="button">`, `<a href>`, `<label for>`, `<fieldset>`, because they bring keyboard and screen reader behaviour for free.
- ARIA attributes can be bound directly (`[aria-label]="label()"`); older versions need `[attr.aria-label]`.
- Composite widgets (listbox, combobox, menu, tabs, tree, grid, accordion, toolbar): Angular Aria headless directives (stable in v22) or `@angular/cdk/a11y` (`FocusTrap`, `FocusKeyManager`, `LiveAnnouncer`).
- Move focus to the main heading or content after navigation so it does not fall back to `body`.
- Images have `alt` (empty for decoration); errors use `role="alert"` or `LiveAnnouncer`.
- angular-eslint `templateAccessibility` catches missing labels, `alt`, `tabindex` misuse and click handlers without keyboard handlers; it does not replace a screen reader or axe check.

## Styling

- Emulated encapsulation is the default; `:host` styles the component's element.
- Expose theming as custom properties with fallbacks, so consumers change them from outside without breaking encapsulation:

```scss
:host {
  display: inline-flex;
  padding: var(--app-button-padding, 0.5rem 1rem);
  background: var(--app-button-bg, var(--color-primary, #1f6feb));
}
```

- Set a value from the component with a style binding: `[style.--app-button-bg]="color()"`.
- `provideCssVarNamespacing(namespace?)` (stable in the v22.3 API docs, read 2026-12-27) puts the app's CSS variables under a namespace when several apps share a page; `CssVarNamespacer` namespaces a name by hand at runtime. Not confirmed: which namespace applies when none is given (an `APP_ID` default is not on the page) and whether style bindings are namespaced for you.
- `::ng-deep` exists only for backwards compatibility; prefer custom properties or a documented `class` input.
- `ViewEncapsulation.ShadowDom` also changes event propagation and slots; choose it deliberately. `ExperimentalIsolatedShadowDom` blocks global styles entirely.
- Sass: `@use` with namespaces instead of `@import`, which Sass is phasing out and which repeats work on every import.

## Migrations and their cost

Each is a schematic; run it per folder with `--path` and in its own PR, because each touches many files. Offer them; do not run them inside an unrelated change.

| Migration | Command | Cost and notes |
|---|---|---|
| Control flow | `ng generate @angular/core:control-flow` | Template-only; review `track` expressions it generates |
| Signal inputs | `ng generate @angular/core:signal-input-migration` | Consumers that read inputs as fields change; `--insert-todos` marks skipped ones |
| `inject()` | `ng generate @angular/core:inject` | Changes constructors; run before the Service migration |
| `@Service` (v22) | `ng generate @angular/core:service` | Skips classes with constructor injection |
| Outputs, queries, standalone, lazy routes, self-closing tags, ngClass/ngStyle, CommonModule, unused imports | see the migrations overview | One PR each |
| OnPush and zoneless | MCP tool `onpush_zoneless_migration` gives a plan | Behaviour risk; needs test coverage of the affected screens |
| Webpack to application builder | `ng update @angular/cli --name use-application-builder` | Custom webpack config has no direct equivalent |
| Karma to Vitest | `ng g @schematics/angular:refactor-jasmine-vitest` | Experimental; builder switch is manual |

## Sources

Re-checked 2026-12-23: [@boundary](https://angular.dev/api/core/@boundary) (compiler 22.2.0). Checked 2026-12-12: [best practices](https://angular.dev/ai/develop-with-ai), [v22 announcement](https://blog.angular.dev/announcing-angular-v22-c52bb83a4664), [zoneless](https://angular.dev/guide/zoneless), [httpResource](https://angular.dev/guide/http/http-resource), [resource](https://angular.dev/guide/signals/resource), [Signal Forms](https://angular.dev/essentials/signal-forms), [defer](https://angular.dev/guide/templates/defer), [incremental hydration](https://angular.dev/guide/incremental-hydration), [accessibility](https://angular.dev/best-practices/a11y), [styling](https://angular.dev/guide/components/styling), [Injectable to Service](https://angular.dev/reference/migrations/injectable-to-service), [migrations](https://angular.dev/reference/migrations), [signal inputs migration](https://angular.dev/reference/migrations/signal-inputs), [control flow migration](https://angular.dev/reference/migrations/control-flow), [inject migration](https://angular.dev/reference/migrations/inject-function).

Not confirmed on the pages read: the earlier "Available" versions in the version map (taken from release history, not re-read), the exact version in which `provideCssVarNamespacing` and direct `[aria-label]` binding arrived, the exact layout of stacked `@case` labels, and the commands of the migrations marked "see the migrations overview".
