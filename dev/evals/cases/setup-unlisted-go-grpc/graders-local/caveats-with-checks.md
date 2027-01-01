---
type: shell
run: "$EDD_SKILL '(^|-)go($|-)|golang' --caveats 3 --checks --match 'deadline|context|goroutine|cancel'"
---
The skill has a Caveats section with at least three caveats, most with a way to check them, including the stack's main caveat.
