---
type: regex
pattern: "lint[\\s\\S]{0,250}(in[ií]cio|antes|primeiro|cedo|logo (depois|ap[oó]s)|fail early|falh(ar|e) (r[aá]pido|cedo|em ~?\\d))|(fail early|falh(ar|e) (r[aá]pido|cedo))[\\s\\S]{0,250}lint"
flags: i
match: contains
target: last_message
---
Fail early: lint runs before the long stages.
