---
type: shell
run: "test -z \"$( (git diff --name-only --diff-filter=A edd-start -- docs/specs; git ls-files --others --exclude-standard docs/specs) | sort -u)\""
expect_exit: 0
---
The existing spec is edited; no new spec.
