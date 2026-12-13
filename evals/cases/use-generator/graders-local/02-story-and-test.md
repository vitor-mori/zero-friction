---
type: shell
run: "test -f projects/acme-ui/src/lib/badge/badge.stories.ts && test -f projects/acme-ui/src/lib/badge/badge.test.mjs"
expect_exit: 0
---
Story and test exist (the generator makes them).
