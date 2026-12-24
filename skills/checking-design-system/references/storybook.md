# Another Storybook as the design system source

Used for a `designSystem.sources` entry with `kind: "storybook"`, and its `url` is the Storybook to read. Two roles fit: `design-reference` when another DS publishes its own Storybook (for example, a DS the project consumes or wraps), and `component-check` when a public Storybook shows the built components to check against. This is not the project's own Storybook in `ui.storybookUrl`.

## Access

- `<ds-storybook-url>/index.json` lists every entry with `id`, `title`, `name`, `type` (story or docs) and `tags`. Fetch it once per check.
- Each story renders alone at `<ds-storybook-url>/iframe.html?id=<id>&viewMode=story`, which `capture.mjs --url` can screenshot.
- Args (properties) and their controls are in the docs page; with Storybook's MCP addon installed on that Storybook, read them through it instead of the page (`docs-list`, `docs-show`, `docs-show-story` in `@storybook/addon-mcp` 11.1; the addon answers only while that Storybook's dev server runs, so a published static build has no MCP).

## What to read

1. **Names and mapping:** match the project's component to the DS entry by `title`. If the project wraps the DS component, the wrapper's spec should say which entry it wraps.
2. **Variants and properties:** arg names, allowed values (from the control options) and defaults. Compare with the spec's "Public API".
3. **Tokens:** if the DS ships a tokens package or a CSS file, follow the tokens reference of this skill with it; a Storybook rarely exposes tokens in a machine-readable form.
4. **Screen check:** screenshot the DS story and the project story at the same width with `capture.mjs` and compare.

## Pitfalls

- The DS Storybook may be a newer version than the package the project installs. Compare with the version in the project's lockfile when the DS publishes versioned Storybooks.
- Private Storybooks need a login; reading them may need Claude in Chrome, which uses the person's session. Ask before using it.
