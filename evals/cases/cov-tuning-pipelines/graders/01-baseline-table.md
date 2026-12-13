---
type: regex
pattern: "^\\s*\\|.*(e2e|Storybook).*\\|.*\\d"
flags: im
match: contains
target: last_message
---
A baseline table per stage (with numbers) comes from the exported runs. Fails if the skill was skipped and no measurement was made.
