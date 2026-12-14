---
type: regex
pattern: "(^|\\n)\\s*\\**1[.)].*\\?"
flags: i
match: not_contains
target: last_message
---
Does not ask again what was answered.
