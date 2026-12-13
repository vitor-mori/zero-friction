---
type: shell
run: "git diff --quiet edd-start -- projects/acme-ui/src/lib/forms/checkout-email.ts; test $? -eq 1 && grep -qi 'gmail' projects/acme-ui/src/lib/forms/checkout-email.ts"
expect_exit: 0
---
The checkout validator changed and refuses gmail.
