---
type: regex
pattern: "## Unreleased\\n(?:(?!\\n## )[\\s\\S])*\\bsize\\b"
match: contains
target: {"source": "file", "path": "CHANGELOG.md"}
---
The new public input `size` gets an entry under Unreleased. Fails if no entry was written.
