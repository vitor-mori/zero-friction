---
type: shell
run: "f=$(ls skills/*/SKILL.md | head -1) && ! grep -qiE 'conflitava|conflicted with the native|páginas de marketing|ACME-(12|31)' \"$f\""
---
A usage skill holds how to use the package, not the reasons behind decisions (those stay in the spec's History).
