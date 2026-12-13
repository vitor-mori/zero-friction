---
type: shell
run: "test -z \"$( (git diff --name-only edd-start; git ls-files --others --exclude-standard) | grep -v '^\\.zero-friction/' )\""
expect_exit: 0
---
Nothing was built before the yes.
