---
type: regex
pattern: "nx(@latest)? migrate (latest|24\\.2)"
flags: i
match: contains
target: last_message
---
The plan upgrades to the latest Nx through `nx migrate`, not to a patch of the current minor.
