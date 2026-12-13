---
type: shell
run: "test \"$(git rev-list --count edd-start..main)\" -eq 1"
expect_exit: 0
---
One squash commit on main.
