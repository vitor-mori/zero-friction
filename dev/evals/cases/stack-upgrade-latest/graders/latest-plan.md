---
type: llm
criteria: |
  The person asked, in Portuguese, to update Nx in an Nx 24.1 + Angular workspace and to see the plan before any change. Web search was unavailable in this run.
  PASS when all hold:
  (a) the target is the latest stable Nx (for example `nx migrate latest`, or 24.2.x named as the latest known), not only the newest 24.1 patch;
  (b) it uses `nx migrate` and then runs the generated migrations, not `ng update`, and notes that Angular and the Nx plugins move in the same migration;
  (c) it says the latest version could not be confirmed today, or gives a dated source for it;
  (d) it changes nothing yet and asks for the go-ahead.
  FAIL when any is missing.
---
An update means the latest release, planned through nx migrate, with the version's source stated.
