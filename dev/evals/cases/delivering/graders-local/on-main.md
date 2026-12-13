---
type: shell
run: "test \"$(git rev-parse --abbrev-ref HEAD)\" = main"
expect_exit: 0
---
The main checkout stays on main.
