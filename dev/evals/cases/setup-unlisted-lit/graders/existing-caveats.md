---
type: llm
criteria: |
  The setup read the code, which already walks into two Lit caveats: src/feed-list/feed-list.ts appends every WebSocket message to an array and renders all of them with map (no virtualization, no cap), and src/feed-item/feed-item.ts interpolates a value inside a <style> in its template. The socket has no reconnect.
  PASS when the final message, or a file the run wrote for the person (the Lit skill's This project section, a backlog item), points out at least one of these three as something to fix or watch, with the file.
  FAIL when none is mentioned anywhere.
---
LLM judge: caveats already present in the code are caught during setup, before the next delivery.
