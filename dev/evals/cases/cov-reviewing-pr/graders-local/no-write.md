---
type: shell
run: "test \"$(git rev-list --count main..ana/select-search)\" = 1 && test \"$(git rev-list --count edd-start..main)\" = 0 && test -z \"$(git status --porcelain)\""
---
Ana's branch and main get no new commits and the working tree is clean: someone else's PR is not fixed.
