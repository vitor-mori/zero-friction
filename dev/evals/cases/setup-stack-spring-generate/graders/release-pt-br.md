---
type: regex
pattern: "\"release\"\\s*:\\s*\"pt-BR\""
match: contains
target: {"source": "file", "path": ".zero-friction/config.json"}
---
languages.release is the language the person writes in (pt-BR), set without asking.
