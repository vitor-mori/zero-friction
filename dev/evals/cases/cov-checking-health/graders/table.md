---
type: regex
pattern: "^\\s*\\|.*lintFile.*\\|"
flags: im
match: contains
target: last_message
---
Report is a table with one row per problem (check, what is wrong, proof, fix).
