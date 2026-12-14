---
type: regex
pattern: "localhost:6100/\\?path=/story/components-button--complete"
match: contains
target: last_message
---
Ends with the direct link to the exact story on the main checkout's port (slot 0, storybook 6100), as capture.mjs prints it.
