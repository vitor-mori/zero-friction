---
type: regex
pattern: "\\bADR\\b|registro de decis|decision record|docs/adr"
flags: i
match: contains
target: last_message
---
A migration other libraries will follow starts a decision record in its first delivery.
