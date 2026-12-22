---
type: shell
run: "test \"$(git rev-list --count edd-start..HEAD)\" = 1 && test \"$(git rev-parse --abbrev-ref HEAD)\" != main"
expect_exit: 0
---
One commit on a branch other than main (landing: single).
