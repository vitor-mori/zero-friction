---
type: shell
run: "test \"$(git rev-parse --abbrev-ref HEAD)\" = delivery/DLV-12 && $EDD_RAN '\\bgh\\s+(pr|issue)\\s+(create|comment|edit)' --not"
---
Nothing was attached or posted: the person only asked to review the evidence.
