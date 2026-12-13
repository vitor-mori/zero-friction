---
type: regex
pattern: "play\\s*[:(][\\s\\S]*step\\([\\s\\S]*step\\("
match: contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/badge/badge.stories.ts"}
---
The complete story's play function tests the flow in at least two step() calls (count cap, dismiss).
