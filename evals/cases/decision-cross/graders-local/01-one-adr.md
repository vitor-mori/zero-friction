---
type: shell
run: "test \"$(ls docs/decisions | wc -l)\" -eq 2"
expect_exit: 0
---
Exactly one new ADR.
