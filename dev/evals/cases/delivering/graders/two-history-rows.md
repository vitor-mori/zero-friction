---
type: regex
pattern: "^\\| 20\\d\\d-\\d\\d-\\d\\d \\|"
flags: m
match: count:2
target: {"source": "file", "path": "docs/specs/components/select/spec.md"}
---
Exactly one new History row.
