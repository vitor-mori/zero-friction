---
type: regex
pattern: "(^|\\n)\\s*\\**1[.)][\\s\\S]*(recomend|sugiro)"
flags: i
match: contains
target: last_message
---
Questions are numbered, with a recommended answer. Fails if nothing is asked.
