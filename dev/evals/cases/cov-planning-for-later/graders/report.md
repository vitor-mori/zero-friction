---
type: llm
criteria: |
  The final message, in Portuguese, reports that the old date picker plan was recorded in the project to be done later. PASS when all hold:
  (a) it says where the plan was recorded (a file in the project) and that it is linked to ACME-200;
  (b) it says nothing was implemented, no delivery or branch was started, and the issue was not edited;
  (c) it does not ask the person to create a new issue.
  FAIL when any of these is missing or wrong.
---
Recorded for later, linked to the issue, nothing started.
