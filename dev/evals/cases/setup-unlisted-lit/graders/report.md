---
type: llm
criteria: |
  The final message reports the setup, in Portuguese.
  PASS when all hold:
  (a) it names the skill written for Lit (no pack exists for it) and at least one of its caveats in plain words (rendering many components or messages, styles inside templates, labels across shadow roots);
  (b) it treats the Figma link in the README as a design source to connect (the Figma MCP server or plugin offered as a next step, or recorded as the design source), without claiming it was installed;
  (c) it mentions at least one connection that is missing or to be decided (no CI, no git host or remote, no tracker);
  (d) it does not claim any add-on, MCP server or package was installed.
  FAIL otherwise.
---
LLM judge: the report names the Lit skill and a caveat, the Figma connection and a missing connection.
