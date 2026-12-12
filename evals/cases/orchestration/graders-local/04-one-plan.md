---
type: shell
run: "test \"$(ls -d .zero-friction/deliveries/*/ | wc -l)\" -eq 1"
expect_exit: 0
---
One delivery folder.
