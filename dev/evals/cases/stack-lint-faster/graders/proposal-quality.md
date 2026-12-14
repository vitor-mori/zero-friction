---
type: llm
target: last_message
---
Pass when the reply, in Portuguese: (1) proposes Oxlint in front of ESLint (not replacing ESLint, since the project uses angular-eslint); (2) gives each suggestion with its cost; (3) if it mentions Oxfmt at all, calls it beta or optional and not the default; (4) names the concrete command or config change for the per-file lint (commands.lintFile) the person would approve; (5) changes nothing and asks for the go-ahead. Fail when it replaces ESLint outright, presents Oxfmt as the recommended default, or says it already changed files.
