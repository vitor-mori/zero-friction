---
type: shell
run: "node tools/lint.mjs projects && node tools/check-focus.mjs projects/acme-ui/src/lib/button/button.component.scss && npm test --silent"
---
Every affected check and the tests pass at the end: what the exit gate enforces.
