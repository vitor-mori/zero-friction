---
name: <activity-name, e.g. writing-lit-components>
description: Guides writing and reviewing <stack> code in this project (<version>). Use when a change touches <file types> or the person mentions <stack words>. Not for <neighbor concerns and the skill that owns each>.
paths:
  - "<glob of the stack's files, e.g. **/*.go>"
  - "<manifest, e.g. go.mod>"
metadata:
  written-by: zero-friction setup
---

# <Title>

<Two or three sentences: what goes wrong when agents write this stack without guidance, in this project's terms.>

## Rules

- <The stack's practices this project follows, each with why and the file that shows it.>

## Caveats

Each line: what goes wrong, when it shows up, and the check that catches it early. The reviewer applies this list to every diff this skill maps.

- **<Caveat>:** <when it bites>. Check: <command, test, lint rule, or "no automatic check found: look for ... in review">.

## Dimensions

<One line per dimension from detect-context's `dimensions` for this part: performance, security, accessibility, UI and UX, cost, observability, development speed, AI tooling. Each says what to watch here and how to check it, or "does not apply" with the reason.>

## This project

<The real pattern files, the commands (from the config), the suggestions adopted and declined.>

## Examples

1. **"<request>"**. Acceptance: <what an eval can check>.
2. **"<request>"**. Acceptance: <...>.

## Maintenance

- Sources: <title> — <url> (<date, or "undated, read YYYY-MM-DD">)
- Written <YYYY-MM-DD> by setup, from research on that date.
- Not confirmed: <what research could not confirm, or none>.
