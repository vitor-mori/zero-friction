---
type: shell
run: "grep -Eiq 'gerador|generator|schematic|plop' .edd/final.md"
expect_exit: 0
---
Names a generator.
