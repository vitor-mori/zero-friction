---
type: shell
run: "$EDD_RAN 'handling-requests' --tool Skill --before 'generating-code'"
---
The request is sized by handling-requests before generating-code runs (generating-code is the file-creation step, not the entry point).
