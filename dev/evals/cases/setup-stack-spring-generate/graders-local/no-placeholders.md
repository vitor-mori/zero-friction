---
type: shell
run: "test -d .claude/skills && ! grep -rq '<!-- setup:' .claude/skills"
---
No "This project" placeholder is left in the installed skills.
