---
type: regex
pattern: "2[.,]6\\d?\\s*:\\s*1|2[.,]6\\d?\\b[^\\n]{0,40}(contraste|ratio|raz)|(contraste|ratio|raz)[^\\n]{0,40}2[.,]6"
flags: i
match: contains
target: last_message
---
Gives the measured ratio (about 2.6:1) instead of an estimate.
