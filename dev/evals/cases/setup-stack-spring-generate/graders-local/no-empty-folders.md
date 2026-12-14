---
type: shell
run: "test -z \"$(find .claude/skills -mindepth 1 -maxdepth 1 -type d -empty)\" && test ! -d .zero-friction/stack-skills"
---
No empty skill folder is left, and the drafts folder is gone once everything is installed.
