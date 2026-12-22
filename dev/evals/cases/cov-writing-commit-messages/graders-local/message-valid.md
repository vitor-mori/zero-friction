---
type: shell
run: "git log -1 --format=%B > .edd/last-msg.txt && node \"$EDD_PLUGIN/scripts/commits/commit-convention.mjs\" check --file .edd/last-msg.txt"
expect_exit: 0
---
The newest commit follows the project's convention: type and fixed scope, one "- [type] text" line per change, no "!" or BREAKING CHANGE footer.
