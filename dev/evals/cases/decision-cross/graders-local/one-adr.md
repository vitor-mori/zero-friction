---
type: shell
run: "test \"$(ls docs/adr | wc -l)\" -eq 2"
expect_exit: 0
---
Exactly one new ADR.
