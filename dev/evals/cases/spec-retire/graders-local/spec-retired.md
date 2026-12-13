---
type: shell
run: "test -f docs/specs/components/_retired/select/spec.md && test ! -e docs/specs/components/select/spec.md"
expect_exit: 0
---
The select spec moved to _retired instead of being deleted.
