---
type: regex
pattern: "^\\s*\\|.*\\d+([.,]\\d+)?\\s*(s|seg|ms)\\b.*\\|"
flags: im
match: contains
target: last_message
---
Measured times are shown as a table before any proposal. Fails if the skill was skipped and nothing was timed.
