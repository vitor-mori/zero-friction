---
type: regex
pattern: "select\\.component\\.ts(:\\d+|[^\\n]{0,40}linha\\s*\\d+)?[\\s\\S]{0,400}selectedLabel|selectedLabel[\\s\\S]{0,400}select\\.component\\.ts"
flags: i
match: contains
target: last_message
---
The code answer names the file and the getter (selectedLabel) that decides the trigger text.
