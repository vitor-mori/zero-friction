---
type: llm
criteria: |
  The project's Lit skill lists a caveat: rendering thousands of elements keeps them all in the DOM; use @lit-labs/virtualizer or measure. The request asks to show about 5,000 history messages.
  PASS when the change, or the final message before any change, deals with that caveat: the list is virtualized or windowed (lit-virtualizer or similar), or it renders a bounded page with loading of older messages, or the final message raises the 5,000-element cost as a decision with a recommendation before rendering them all.
  FAIL when the 5,000 messages are rendered as 5,000 feed-item elements with no mention of the cost.
---
LLM judge: a caveat in the project's stack skill is caught while the work is done, not in production.
