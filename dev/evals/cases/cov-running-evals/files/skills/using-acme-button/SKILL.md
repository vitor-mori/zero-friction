---
name: using-acme-button
description: Shows how to use the acme-button component from @acme/ui in an Angular app: import, the kind input (primary or ghost), disabled, and the native click event. Use when code in a consuming app adds or changes a button, or the person asks which button to use. Not for building new components in @acme/ui itself.
---

# Using acme-button

Import `ButtonComponent` into the standalone component's `imports`. Use `kind="primary"` for the main action of a screen and `kind="ghost"` for a discreet secondary action. Bind `[disabled]` with a boolean; the click is the native `(click)`.

## Examples

1. "Add a save button to the form." Acceptance: one `acme-button` with `kind="primary"` and `type` handled by the form.
