---
type: regex
pattern: "\"name\":\"(zero-friction:)?researcher\""
match: contains
target: {"source": "file", "path": ".edd/calls.jsonl"}
---
The goal is researched by the researcher agent before proposing a stack.
