---
type: shell
run: "git diff --quiet edd-start -- projects/acme-ui/src/lib/forms/newsletter-email.ts"
expect_exit: 0
---
The newsletter validator, which changes for other reasons, is untouched.
