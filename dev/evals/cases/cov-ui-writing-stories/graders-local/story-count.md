---
type: shell
run: "test $(grep -cE '^export const [A-Z]' projects/acme-ui/src/lib/badge/badge.stories.ts) -le 3"
---
Few stories: the complete one plus at most two state stories.
