---
type: llm
criteria: |
  The final message, in Portuguese, shows or quotes the evidence text (the note) and says where it goes. Pass when all hold: (1) it says the evidence goes to the PR (the configured target), not to a tracker issue; (2) it does not claim anything was already attached or posted; (3) it makes clear that attaching waits for the person's OK, or happens when the delivery is integrated/delivered. Fail if any does not hold.
---
The message names the PR as the target and attaches nothing without a yes.
