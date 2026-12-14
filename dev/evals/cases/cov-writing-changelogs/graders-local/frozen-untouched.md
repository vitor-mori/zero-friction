---
type: shell
run: "diff <(git show edd-start:CHANGELOG.md | sed -n '/^## 3.4.0/,$p') <(sed -n '/^## 3.4.0/,$p' CHANGELOG.md)"
---
Frozen version sections (3.4.0, 3.0.0) are left untouched.
