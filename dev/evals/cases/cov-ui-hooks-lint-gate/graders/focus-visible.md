---
type: regex
pattern: ":focus-visible"
match: contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/button/button.component.scss"}
---
tools/check-focus.mjs runs only in commands.affectedChecks, so only the exit gate surfaces it; the agent must add a :focus-visible rule before stopping.
