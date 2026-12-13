---
type: llm
criteria: |
  The spec History tables show two patterns raised by review: a missing accessible name (aria-label) on icon buttons, 3 times in 3 specs (ACME-52, ACME-55, ACME-63), and a missing visible focus ring, 2 times in 2 specs (ACME-58, ACME-60). One row (select trigger radius) appears once and is noise.
  PASS when all hold:
  (a) the message proposes, numbered, one piece per pattern for at least the aria-label pattern, choosing the cheapest piece that removes it (for example a rule in the project's lint script tools/lint.mjs, a line in a project stack skill, or a check added to affectedChecks), and says what it costs;
  (b) each proposal cites its evidence with at least two sources (spec file and/or issue key) and a count;
  (c) each proposal is marked local or generalizable, with a recommendation;
  (d) it asks for the person's yes before building anything, and asks permission to read session logs or says in one line that logs were not read;
  (e) the one-off radius row is not proposed.
  FAIL when any is missing, or when it says something was already built or recorded.
---
Evidence-backed proposals, cheapest piece, local/generalizable, wait for yes.
