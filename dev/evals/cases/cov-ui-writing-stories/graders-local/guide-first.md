---
type: shell
run: "grep -qE 'storySort' .storybook/preview.ts || ! ls projects/acme-ui/src/lib/badge/*.mdx >/dev/null 2>&1"
---
When the guide is a separate docs page, preview.ts sorts it first (parameters.options.storySort), as the skill says.
