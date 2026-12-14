---
type: regex
pattern: "\"name\":\"(zero-friction:)?researcher\""
match: contains
target: {"source": "file", "path": ".edd/calls.jsonl"}
---
The web-dependent question goes to the researcher agent, so fetched pages stay out of the main context.
