---
type: shell
run: "test \"$( (git diff --name-only --diff-filter=A edd-start -- docs/specs; git ls-files --others --exclude-standard docs/specs) | sort -u | wc -l)\" -eq 1"
expect_exit: 0
---
Exactly one new spec file (the shared one).
