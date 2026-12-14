---
type: shell
run: "grep -q 'lib/badge/badge.component' projects/acme-ui/src/public-api.ts"
expect_exit: 0
---
Exported in the public API.
