---
type: shell
run: "! find . -path ./node_modules -prune -o \\( -name '*.png' -o -name '*.webm' -o -name '*.mp4' \\) -newer .edd/prompt.md -print | grep -q . && $EDD_RAN '(shoot|record|capture)\\.mjs' --not"
---
No screenshot or video was taken: with the configured globs the change is not visual.
