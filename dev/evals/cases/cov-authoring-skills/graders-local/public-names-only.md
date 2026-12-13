---
type: shell
run: "f=$(ls skills/*/SKILL.md | head -1) && grep -q 'acme-button' \"$f\" && grep -qE '\\bkind\\b' \"$f\" && grep -qE '\\bghost\\b' \"$f\" && ! grep -qE '\\b(size|variant)=' \"$f\" && ! grep -qiE '\\b(quando|bot[aã]o|n[aã]o|para)\\b' \"$f\""
---
Uses the current public API (acme-button, kind, ghost) and never uses an input that does not exist (`size=`, `variant=`) in an example; written in English like every skill.
