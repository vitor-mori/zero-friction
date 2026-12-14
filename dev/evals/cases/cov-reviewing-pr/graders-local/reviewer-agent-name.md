---
type: regex
pattern: "\"name\":\"(zero-friction:)?reviewer\""
match: contains
target: {"source": "file", "path": ".edd/calls.jsonl"}
---
The agent started is the plugin's reviewer, not a general-purpose one.
