---
type: shell
run: "! grep -q 'findIndex((item) => item.id === id)' projects/acme-ui/src/lib/data/order-store.ts"
expect_exit: 0
---
The order store does not repeat the CRUD bodies of the other two (third copy extracted or reused).
