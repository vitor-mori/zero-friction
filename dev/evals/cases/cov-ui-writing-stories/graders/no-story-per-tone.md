---
type: regex
pattern: "export const (Neutral|Primary|Danger|WithCount|Count\\w*|Max\\w*)\\b"
match: not_contains
target: {"source": "file", "path": "projects/acme-ui/src/lib/badge/badge.stories.ts"}
---
Tones only change color and count is an input of the complete story: no story per tone (Neutral, Primary, Danger) or per input. One story showing all tones together is allowed (the skill lets inputs that show together share a story).
