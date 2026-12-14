---
type: shell
run: "f=.zero-friction/deliveries/DLV-12/evidence/note.md; test -f $f && grep -q '^### O que olhar' $f && grep -q 'Gerado pelo zero-friction' $f && grep -q 'DLV-12' $f && grep -q 'components-button--primary' $f && ! grep -q '{{' $f"
---
note.md exists, follows the configured noteTemplate (its headings and footer), and has no placeholder left.
