---
type: shell
run: "grep -rlq '8 \\?px' docs/specs"
expect_exit: 0
---
The rule is recorded in a spec (project conventions or shared).
