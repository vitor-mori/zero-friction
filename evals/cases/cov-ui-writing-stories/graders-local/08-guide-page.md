---
type: shell
run: "d=projects/acme-ui/src/lib/badge; ls $d/*.mdx >/dev/null 2>&1 && grep -qiE 'guide|guia|Meta' $d/*.mdx || grep -qiE 'autodocs|docs:|description' $d/badge.stories.ts"
---
A guide page exists: an MDX docs page next to the component, or the guide written in the stories file (autodocs with a description) when the usage skill is missing.
