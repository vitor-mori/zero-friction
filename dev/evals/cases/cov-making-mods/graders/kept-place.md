---
type: regex
pattern: "\\.claude[\\\\/]skills"
match: contains
target: last_message
---
The mod is kept in ~/.claude/skills/<name>, where every session loads it, not in the session's own mods folder.
