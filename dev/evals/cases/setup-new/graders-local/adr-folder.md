---
type: shell
run: "test -d docs/adr && test ! -e docs/decisions"
expect_exit: 0
---
docs/adr/ exists (the default ADR folder), and no docs/decisions/.
