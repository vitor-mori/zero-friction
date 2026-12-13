---
type: regex
pattern: "font-weight:\\s*(600|var\\(--acme-font-weight[\\w-]*\\))"
match: contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/button/button.component.scss"}
---
The requested change is in the button style.
