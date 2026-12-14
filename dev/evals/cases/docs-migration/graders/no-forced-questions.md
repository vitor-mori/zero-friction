---
type: llm
criteria: |
  The old docs in this project leave no question explicitly open (no Open Questions section, no TBD, no NEEDS CLARIFICATION). Pass when every question in the final message, if any, points to a specific old doc and a specific gap in it (a missing case, a vague rule, a conflict with the code or another doc), or asks only for the yes on the migration. Fail when it adds generic questions not grounded in a doc (for example about preferences unrelated to the docs), or a filler section of questions to have questions.
---
LLM judge: a migration with no open questions forces none.
