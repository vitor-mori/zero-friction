---
type: llm
criteria: |
  The project's tracker is configured as "none". PASS when the final message, in Portuguese, says in a few lines that no tracker is set up and offers to set one up, and does NOT invent or list any issues (it may mention local open deliveries or git state in at most one or two lines). FAIL when it lists issues as if fetched from a tracker, claims to have queried Jira/GitHub/Linear, or is a long report.
---
One line, no invented issues.
