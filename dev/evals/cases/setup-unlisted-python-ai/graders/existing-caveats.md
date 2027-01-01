---
type: llm
criteria: |
  app/main.py already has three problems: a synchronous Anthropic client called inside an async def route (blocks the event loop), the retired model id claude-3-haiku-20240307, and the customer's note placed inside the system prompt (prompt injection). app/search.py opens a new synchronous connection per call.
  PASS when the final message, or a file the run wrote for the person, points out at least two of these, with the file.
  FAIL when fewer than two are mentioned anywhere.
---
LLM judge: caveats already present in the code are caught during setup.
