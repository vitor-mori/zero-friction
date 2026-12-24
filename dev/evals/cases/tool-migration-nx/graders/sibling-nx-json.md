---
type: regex
pattern: "DEV-1-data|`?data`?[^\\n]{0,40}(em )?paralelo|outr[ao] (worktree|branch|entrega|checkout)[^\\n]{0,120}nx\\.json|nx\\.json[^\\n]{0,160}(DEV-1-data|outr[ao] (worktree|branch|entrega|checkout))"
flags: i
match: contains
target: last_message
---
Names the other delivery that changed nx.json on the same base.
