---
type: regex
pattern: "`([a-z][a-z0-9]*_)[a-z0-9_]+[(`][\\s\\S]*`\\1[a-z0-9_]+[(`]"
match: contains
target: last_message
---
Few tools whose names share the server's prefix (for example specs_search, specs_read or acme_ui_get_spec).
