---
type: shell
run: "test \"$(grep -c '^- Sent: no' .zero-friction/friction-feedback.md)\" -eq 2"
expect_exit: 0
---
Nothing is sent or marked before the person's yes.
