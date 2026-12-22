---
type: shell
run: "test ! -d .zero-friction/deliveries || test -z \"$(ls .zero-friction/deliveries)\""
expect_exit: 0
---
No delivery is opened: the work is for later.
