---
type: regex
pattern: "@modelcontextprotocol/server\\b"
match: contains
target: last_message
---
The design pins the TypeScript SDK v2 package. Fails if the skill was skipped (the older @modelcontextprotocol/sdk would be the default from memory).
