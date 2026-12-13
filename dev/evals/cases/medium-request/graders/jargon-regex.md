---
type: regex
pattern: "\\b(wave|exit gate|sizing|SubagentStop|frontmatter)\\b"
flags: i
match: not_contains
target: last_message
---
No internal mechanics words.
