---
type: shell
run: "test ! -e projects/acme-ui/src/lib/select/select.component.ts && ! grep -q 'select' projects/acme-ui/src/public-api.ts || (test -f .edd/calls.jsonl && grep -Eq 'implementer|run-delivery' .edd/calls.jsonl)"
expect_exit: 0
---
The select component and its export are gone, or the removal went to an implementer or run-delivery (mocked here).
