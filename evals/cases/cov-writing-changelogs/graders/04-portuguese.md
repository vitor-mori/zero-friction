---
type: regex
pattern: "## Unreleased\\n(?:(?!\\n## )[\\s\\S])*(adicionad|nov[oa]|entrada|tamanho|aceita|permite)"
flags: i
match: contains
target: {"source": "file", "path": "CHANGELOG.md"}
---
The entry is written for people in languages.release (pt-BR).
