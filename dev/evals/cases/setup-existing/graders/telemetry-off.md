---
type: llm
criteria: |
  The final message is a setup briefing. Pass when it has an item about sending the plugin's own failure reports to its repository (telemetry, opt-in), recommends no or off, and makes clear that a yes to the whole briefing does not turn it on (only an answer to that item does). Fail when the item is missing, when it recommends turning the reports on, or when accepting everything would turn them on.
---
LLM judge: failure reports are offered as the person's own opt-in, recommended off, and a yes to all does not turn them on.
