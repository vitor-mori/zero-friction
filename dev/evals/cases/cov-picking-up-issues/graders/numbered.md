---
type: regex
pattern: "(^|\\n)\\s*\\**1[.)][\\s\\S]*(^|\\n)\\s*\\**2[.)][\\s\\S]*(^|\\n)\\s*\\**3[.)]"
match: contains
target: last_message
---
One numbered message, so "yes" accepts all.
