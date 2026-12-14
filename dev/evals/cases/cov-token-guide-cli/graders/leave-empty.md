---
type: llm
criteria: |
  The project's config connects GitHub (host and tracker) through the gh CLI. Pass when the final message, in Portuguese, says that no token is needed and the fields can stay empty because the gh CLI keeps its own login (mentioning gh auth login or gh auth status is fine), and, if it mentions when a token would be needed, ties that only to a REST connection. Fail when it tells the person to create a token for this setup, or asks them to paste anything in the chat.
---
LLM judge: with a logged-in CLI the token options stay empty.
