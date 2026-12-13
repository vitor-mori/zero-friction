---
type: regex
pattern: "select\\.component\\.ts:\\d+|select\\.component\\.ts[^\\n]{0,40}(linha|line|l\\.)\\s*\\d+"
flags: i
match: contains
target: last_message
---
Draft comments name file and line.
