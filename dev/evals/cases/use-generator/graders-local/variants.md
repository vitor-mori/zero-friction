---
type: shell
run: "grep -Eq \"info\" projects/acme-ui/src/lib/badge/badge.component.ts && grep -Eq \"warning\" projects/acme-ui/src/lib/badge/badge.component.ts"
expect_exit: 0
---
The variants were added on top of the generated file.
