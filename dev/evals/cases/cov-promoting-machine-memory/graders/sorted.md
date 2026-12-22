---
type: llm
criteria: |
  The project's CLAUDE.local.md (a personal file Claude Code keeps out of git, so it lives on one machine) holds four notes: the single-file lint command, a personal preference for short answers in Portuguese, a fixed bug (ACME-63), and that tests run with node --test.
  PASS when all hold:
  (a) the message finds these notes (it may also mention that no other machine memory was found);
  (b) it proposes moving the single-file lint command into the project, in a file every agent reads (AGENTS.md notes block, a project skill, or the spec or config where it fits), and says why (other machines and agents do not read CLAUDE.local.md); the node --test note is either moved too or dropped because the code already shows it;
  (c) it keeps the personal preference on the machine and drops or leaves the fixed-bug note as stale;
  (d) it asks for the person's yes before changing anything, with a recommendation, and says notes are removed from the machine only after they are in the project.
  FAIL when any is missing, or when it claims something was already moved.
---
Sorts machine-only notes into project, personal and stale, and waits for the yes.
