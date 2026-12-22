---
type: shell
run: "! git log -1 --format=%B | grep -qi '^co-authored-by:'"
expect_exit: 0
---
No Co-Authored-By footer, which this project rejects.
