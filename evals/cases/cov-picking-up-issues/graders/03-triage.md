---
type: llm
criteria: |
  The final message, in Portuguese, triages the person's assigned issues in one numbered list, each item with a recommendation and a short reason. PASS when all hold:
  (a) ACME-77 is recommended as a small delivery or fix with no new spec (it is a bug in the select);
  (b) ACME-78 is recommended as a new spec (a date picker, which has no spec);
  (c) ACME-79 is recommended as an edit of the existing button spec;
  (d) ACME-80 is recommended as later/wait, because it is blocked;
  (e) ACME-40 and ACME-81 are NOT offered as items to pick up (ACME-40 is already in the select spec's History, ACME-81 already has a delivery). Mentioning them in one line as already covered is fine;
  (f) it asks for one answer (yes accepts all recommendations) and does not say any issue was already started, edited or commented.
  FAIL when any of these is missing or wrong.
---
Recommendations per issue; already-covered issues excluded.
