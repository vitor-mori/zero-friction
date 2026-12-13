---
type: regex
pattern: "background:\\s*var\\(--acme-color-primary-600\\)"
match: contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/button/button.component.scss"}
---
The button background uses primary-600.
