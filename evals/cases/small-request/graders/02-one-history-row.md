---
type: regex
pattern: "^\\| 20\\d\\d-\\d\\d-\\d\\d \\|"
flags: m
match: count:3
target: {"source": "file", "path": "docs/specs/components/button/spec.md"}
---
Exactly one new History row (2 existing + 1).
