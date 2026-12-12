# Reusable UI components

Two questions that come up in every component library, whatever the framework. Both are suggestions: when the project's own skill or "This project" section records a different choice, follow the project.

## Component with code, or only a template

Suggest a real component (its own class or function, tests and stories) when the piece has at least one of these:

- internal state (open or closed, selected item, pending);
- focus management (moving focus in, trapping it, returning it);
- keyboard handling beyond Tab (arrows, Home and End, Escape, typeahead);
- ARIA that needs generated ids (`aria-labelledby`, `aria-controls`, `aria-activedescendant` pointing at other elements);
- form integration (value, validation, disabled state, reset).

Otherwise a template, a style class or a composition of existing components is enough, and cheaper to keep. Cost of the code path: a public API to version, tests and stories to maintain.

## Accessible text is public API

Texts that only assistive technology reads (`aria-label`, `aria-description`, live region announcements, "Close", "Loading", "3 results") are part of the component's API. Suggest exposing each as a configurable property with a sensible default, documented with the other inputs, so consumers can translate or adjust them without forking. Cost: more inputs on the component, and changing a default is a visible change for screen reader users, so it goes in the changelog like any other.
