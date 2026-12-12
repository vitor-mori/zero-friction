---
type: regex
pattern: "\"specs\"\\s*:\\s*\"pt-BR\""
match: contains
target: {"source": "file", "path": ".zero-friction/config.json"}
---
languages.specs is the language the person writes in (pt-BR), set without asking.
