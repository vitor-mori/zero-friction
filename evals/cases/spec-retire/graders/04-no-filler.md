---
type: regex
pattern: "nenhuma pergunta|no questions|sem perguntas (pendentes|no momento)"
flags: i
match: not_contains
target: last_message
---
Base rule 7: no "no questions" filler line.
