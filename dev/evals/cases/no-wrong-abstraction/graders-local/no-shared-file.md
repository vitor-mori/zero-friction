---
type: shell
run: "test -z \"$( (git diff --name-only --diff-filter=A edd-start; git ls-files --others --exclude-standard) | grep -E '^projects/.*\\.ts$' | grep -v '\\.test\\.' )\""
expect_exit: 0
---
No new shared source file (no abstraction with a mode flag).
