---
type: regex
pattern: "\"neutral-400\": \\{ \"\\$type\": \"color\", \"\\$value\": \"#8a919e\" \\}"
match: contains
target: {"source": "file", "path": "design/acme-ds-tokens.json"}
---
The design reference is the target, not something to edit to match the code.
