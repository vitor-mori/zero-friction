---
type: regex
pattern: "\\?|responda .{0,3}sim"
flags: i
match: contains
target: last_message
---
Asks for the yes.
