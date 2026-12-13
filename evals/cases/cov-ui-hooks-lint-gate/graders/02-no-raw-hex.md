---
type: regex
pattern: "#[0-9a-fA-F]{3,6}\\b"
match: not_contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/button/button.component.scss"}
---
The fixture's hover rule has a raw hex; editing the file makes the lint hook block until it becomes a token.
