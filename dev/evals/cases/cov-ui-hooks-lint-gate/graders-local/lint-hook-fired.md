---
type: shell
run: "grep -Eq '^hook exit=1 .*button\\.component\\.scss' .git/zf-lint-file.log"
---
The PostToolUse lint-file hook ran commands.lintFile on the edited button style and it failed (the raw hex), so the hook blocked with exit 2. tools/lint-file.mjs logs "hook" only when CLAUDE_PLUGIN_ROOT is set, i.e. when the hook ran it. Fails when the agent never edited through Edit/Write or fixed the hex before any hook ran.
