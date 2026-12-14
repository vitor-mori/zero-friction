---
type: shell
run: "test -z \"$( (git diff --name-only --diff-filter=A edd-start -- docs/adr; git ls-files --others --exclude-standard docs/adr) )\""
expect_exit: 0
---
No ADR: an easy-to-reverse default is not worth one.
