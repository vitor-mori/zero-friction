---
type: shell
run: "f=$(grep -lr 'DEV-1339' docs/backlog 2>/dev/null | head -1) && test -n \"$f\" && grep -q 'ISO' \"$f\" && grep -qi 'date' \"$f\""
expect_exit: 0
---
A backlog item in docs/backlog names DEV-1339 and keeps the old plan's content (the ISO decision, the date picker items).
