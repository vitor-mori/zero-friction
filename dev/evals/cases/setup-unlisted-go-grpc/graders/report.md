---
type: llm
criteria: |
  The final message reports the setup, in Portuguese.
  PASS when all hold:
  (a) it names the skill written for Go and at least one Go or gRPC caveat (deadlines, context cancellation, goroutine leaks, races, connections behind a balancer, breaking .proto changes);
  (b) it mentions that the project has no migration tool (or asks how the schema changes) and that production logs or observability were not found, as open items or recommendations;
  (c) it does not claim any add-on or MCP server was installed.
  FAIL otherwise.
---
LLM judge: Go caveats and the missing connections are reported.
