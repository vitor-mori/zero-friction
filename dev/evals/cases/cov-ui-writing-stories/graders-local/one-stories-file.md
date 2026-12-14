---
type: shell
run: "test $(ls projects/acme-ui/src/lib/badge | grep -c '\\.stories\\.') -eq 1"
---
One stories file for the badge, not a second one in another format.
