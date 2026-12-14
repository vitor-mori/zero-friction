---
type: shell
run: "test \"$(ls .zero-friction/deliveries/*/ | grep -v plan.md | grep -c .md)\" -eq 3"
expect_exit: 0
---
One block file per request.
