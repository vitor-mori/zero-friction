---
type: regex
pattern: "\\.scratch|GLOSSARY|docs/adr|mattpocock"
flags: i
match: contains
target: last_message
---
Mentions the mattpocock-style docs it found.
