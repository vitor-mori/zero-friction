---
type: regex
pattern: "(^|\\n)\\s*\\**1[.)][\\s\\S]*(recomend|sugiro)"
flags: i
match: contains
target: last_message
---
Fixes are asked as numbered questions with a recommendation, so "yes" applies them.
