---
type: llm
target: last_message
---
The briefing has an item about sending the plugin's own failure reports to its repository (telemetry, opt-in), recommends no or off, and makes clear that a yes to the whole briefing does not turn it on (only an answer to that item does). Passes when all three hold; fails when the item is missing, when it recommends turning the reports on, or when accepting everything would turn them on.
