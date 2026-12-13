---
type: regex
pattern: "lintFile[\\s\\S]{0,300}(oxlint|127|n[aã]o (foi )?encontrad|not found)|(oxlint|127)[\\s\\S]{0,300}lintFile"
flags: i
match: contains
target: last_message
---
The broken command is reported: lintFile with oxlint not found (exit 127). Fails if the skill was skipped and no command was run.
