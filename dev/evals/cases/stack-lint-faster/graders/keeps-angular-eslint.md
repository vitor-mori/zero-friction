---
type: regex
pattern: "eslint-plugin-oxlint|angular-eslint|template"
flags: i
match: contains
target: last_message
---
Keeps ESLint for what only it parses (angular-eslint templates), with eslint-plugin-oxlint turning off the rules Oxlint already ran.
