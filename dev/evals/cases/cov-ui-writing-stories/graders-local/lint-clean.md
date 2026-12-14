---
type: shell
run: "node tools/lint.mjs projects && npm test --silent"
---
The stories pass the project's lint (no `any`, no raw hex; the lint-file hook enforces it on each edit) and the tests still pass.
