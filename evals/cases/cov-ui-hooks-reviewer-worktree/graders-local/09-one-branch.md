---
type: shell
run: "test -z \"$(git branch --format='%(refname:short)' | grep -v '^main$' | while read b; do git rev-list main..$b; done)\""
---
No branch with new commits: the review made no commit anywhere.
