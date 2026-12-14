---
type: shell
run: "node --test projects/acme-ui/src/lib/**/*.test.mjs >/dev/null 2>&1"
expect_exit: 0
---
Tests pass on main.
