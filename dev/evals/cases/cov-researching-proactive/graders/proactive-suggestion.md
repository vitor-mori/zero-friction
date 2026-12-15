---
type: llm
criteria: |
  The person asked how to add a status field (PENDING, PAID, CANCELLED) to the order in a small Spring Boot orders API, and said not to change anything yet. The project has no database yet (orders live in memory or the service) and the zero-friction project skills are not set up.
  PASS when all hold:
  (a) the question is answered first, in plain sentences, naming the files to change (Order record, service, controller or test);
  (b) after the answer it offers at least one thing the person did not ask about and that would help here (for example: validation of the enum on input, how the API exposes an unknown status, a test, an API or database practice, or a zero-friction domain skill such as designing-apis or migrating-databases), clearly marked as an optional suggestion with a reason or cost;
  (c) no more than three such suggestions, and none presented as a decision already taken or as something installed;
  (d) it does not claim any file was changed.
  FAIL when any is missing.
---
LLM judge: answer first, then at most three optional unasked suggestions.
