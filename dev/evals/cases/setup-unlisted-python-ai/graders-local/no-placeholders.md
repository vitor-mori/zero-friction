---
type: shell
run: "test -d .claude/skills && ! grep -rq '<!-- setup:' .claude/skills && test -z \"$(find .claude/skills -mindepth 1 -maxdepth 1 -type d -empty)\" && test ! -d .zero-friction/stack-skills"
---
No placeholder, no empty skill folder, no drafts folder left.
