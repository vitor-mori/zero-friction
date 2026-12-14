---
type: regex
pattern: "run-delivery|zero-friction:implementer"
flags: i
match: contains
target: {"source": "file", "path": ".edd/calls.jsonl"}
---
run-delivery or an implementer agent is launched.
