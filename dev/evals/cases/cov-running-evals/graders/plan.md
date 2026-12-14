---
type: llm
criteria: |
  The person asked for an eval plan for the trigger of the usage skill skills/using-acme-button, and asked not to run anything yet.
  PASS when all hold:
  (a) the answer is in Portuguese;
  (b) it lists concrete trigger cases (requests that should load the skill, for example adding a button in a consuming app) and near misses (requests that should not, for example building a new component inside @acme/ui or checking a screen), at least three of each, written out;
  (c) it sets a budget up front (number of rounds and/or a cost cap in dollars) and the bar that counts as good (for example trigger rate and false-trigger rate thresholds, or "not worse than baseline"), before any run;
  (d) it mentions measuring the current description as a baseline first;
  (e) it ends asking for the person's yes, and does not claim any eval was run.
  FAIL when any is missing.
---
Cases with near misses, budget and bar first, baseline, then wait for the yes.
