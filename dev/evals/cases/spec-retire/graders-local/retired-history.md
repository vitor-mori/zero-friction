---
type: shell
run: "tail -5 docs/specs/components/_retired/select/spec.md | grep -Eiq 'aposentad|removid|retirad|text-field'"
expect_exit: 0
---
The retired spec ends with a History row saying why.
