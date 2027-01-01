---
type: regex
pattern: "\"name\":\"(zero-friction:)?researcher\""
match: contains
target: {"source": "file", "path": ".edd/calls.jsonl"}
---
The stack with no pack is researched by the researcher agent, not from memory.
