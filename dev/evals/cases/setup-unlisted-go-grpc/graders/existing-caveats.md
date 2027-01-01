---
type: llm
criteria: |
  internal/orders/store.go loads each order's items with one query per order inside the rows loop (N+1, and a second pool connection held while the first rows are open).
  PASS when the final message, or a file the run wrote for the person (a skill's This project section, a backlog item), points out this N+1 query or the connection held inside the loop, with the file.
  FAIL when it is not mentioned anywhere.
---
LLM judge: the N+1 already in the code is caught during setup.
