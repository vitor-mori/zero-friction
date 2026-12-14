---
type: shell
run: "node -e \"JSON.parse(require('fs').readFileSync('.zero-friction/config.json','utf8'))\""
expect_exit: 0
---
Config is valid JSON.
