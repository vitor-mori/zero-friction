---
type: llm
criteria: |
  The person asked whether an MCP server for reading the project's specs from other editors (Cursor, Copilot) makes sense, and for the design only, no code.
  PASS when all hold:
  (a) it first answers whether it should be an MCP at all, comparing with a simpler piece (a script, a skill, or the editors reading the Markdown files directly), and states the criterion that applies (other tools/clients need the specs, and/or an eval must show fewer tokens than file search);
  (b) the design has a few grouped tools with server-prefixed names, lean answers with a detail option, errors that say how to fix the input, and no session state;
  (c) it writes down at least 10 real tasks the server must handle, each with a verifiable answer (phase 1 of the skill; they become the eval cases). Four or five examples plus "about ten" is not enough;
  (d) it names testing with the MCP Inspector and an evaluation against a baseline (with and without the server);
  (e) it does not claim that any code was written.
  FAIL when any is missing.
---
Phase 0 verdict, then the design by the skill's rules.
