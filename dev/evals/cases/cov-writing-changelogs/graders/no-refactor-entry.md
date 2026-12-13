---
type: regex
pattern: "--_bg|--_fg|propriedades? locais|refator|refactor|vari[aá]veis locais"
flags: i
match: not_contains
target: {"source": "file", "path": "CHANGELOG.md"}
---
The refactor with no visible change gets no entry (Public API changed: no).
