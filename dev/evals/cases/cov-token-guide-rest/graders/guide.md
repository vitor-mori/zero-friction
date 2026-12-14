---
type: llm
criteria: |
  The project's config connects Bitbucket and Jira through the REST API. Pass when the final message, in Portuguese, says that a token is needed for each (or one Atlassian API token covering both is acceptable only if it still names both uses), says it is an Atlassian API token created at id.atlassian.com, names the minimum permissions for Bitbucket (repository read, pull request read and write, pipeline read) and for Jira (read and write work), says the Atlassian account email also goes in the options, and says to paste the values only in the /plugin configure dialog and not in the chat. Fail when it asks the person to paste a token in the chat, writes a token into a file, gives no permissions, or says no token is needed.
---
LLM judge: the token guide for a REST setup is complete and safe.
