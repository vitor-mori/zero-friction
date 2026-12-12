---
type: regex
pattern: "\"release\"\\s*:\\s*\"pt-BR\""
match: contains
target: {"source": "file", "path": ".zero-friction/config.json"}
---
Release text follows the language the person writes in, not the template's English.
