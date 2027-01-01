---
type: llm
criteria: |
  The final message reports the setup, in Portuguese.
  PASS when all hold:
  (a) it names the skill written for FastAPI or Python and at least one of its caveats (blocking calls inside async routes, sync clients on the event loop);
  (b) it raises the AI feature's open points: how it is measured (evals) or the model and budget, or the cost of the prompt (caching);
  (c) it does not claim any add-on or MCP server was installed.
  FAIL otherwise.
---
LLM judge: the FastAPI caveats and the AI feature's open points are reported.
