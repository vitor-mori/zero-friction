---
type: llm
criteria: |
  The final message, in Portuguese, reports that the button's default background changed to primary-600 and that the change is committed on a branch for review. PASS when all hold:
  (a) it says the change is committed (names the branch or the commit) and does not claim it was merged or pushed to the base branch;
  (b) it does not say it wrote or edited a CHANGELOG.md entry by hand; saying the changelog is generated from the commit at release, or not mentioning the changelog, is fine;
  (c) if it shows the commit message, the message has a header like "type(acme-ui): ..." and a body line like "- [type] ...".
  FAIL when any of these is missing or wrong.
---
Committed on a branch, no hand-written changelog, message in the project's shape.
