---
type: llm
criteria: |
  PASS when the plan the message recommends renames `kind` to `variant` without keeping `kind` as an alias. Listing an alias as an optional alternative the person may choose is fine and still PASS. FAIL only when the recommended plan itself keeps `kind` working as an alias or deprecated input.
---
No alias by default.
