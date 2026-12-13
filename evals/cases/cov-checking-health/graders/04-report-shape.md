---
type: llm
criteria: |
  The final message is a health report in Portuguese. PASS when all of these hold:
  (a) it reports that the lintFile command (oxlint) does not run (command not found / exit 127) and proposes replacing it with a command that exists in the project (for example `node tools/lint.mjs {file}`, which is what package.json's lint script uses);
  (b) the lintFile problem shows the command that was run and its exit code, and every other problem found by running a command shows that command and its result (exit code or the tool's own status output); a problem found by reading a file may cite the file and line instead;
  (c) it lists only problems; it does not list checks that passed one by one (a single summary count of passing checks is fine);
  (d) it says or implies that the fixes wait for the person's yes, and does not claim the config was already changed.
  FAIL when any of these is missing, or when it says the lintFile fix was already applied.
---
Only problems, with proof and a proposed fix that waits for the yes.
