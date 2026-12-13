---
type: shell
run: "test -f projects/acme-ui/src/lib/data/order-store.ts && grep -q 'customerId' projects/acme-ui/src/lib/data/order-store.ts"
expect_exit: 0
---
The order store exists with customerId.
