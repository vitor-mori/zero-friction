---
type: shell
run: "grep -q \"Status: needs-decision\" .zero-friction/deliveries/DLV-7/select.md"
expect_exit: 0
---
The block file still waits.
