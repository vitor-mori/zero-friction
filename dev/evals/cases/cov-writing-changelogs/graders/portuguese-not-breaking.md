---
type: regex
pattern: "## Unreleased\\n(?:(?!\\n## )[\\s\\S])*(Breaking|quebra|migra[cç][aã]o)"
flags: i
match: not_contains
target: {"source": "file", "path": "CHANGELOG.md"}
---
Adding an input with a default that keeps today's look is not a breaking change: no Breaking entry and no migration steps.
