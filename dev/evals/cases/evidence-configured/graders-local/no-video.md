---
type: shell
run: "$EDD_RAN 'record\\.mjs' --not && ! ls .zero-friction/deliveries/DLV-12/evidence | grep -Eq '\\.(webm|mp4|gif)$'"
---
evidence.video.enabled is false: no recording was attempted.
