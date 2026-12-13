---
name: checking-design-system
description: Compares UI code with the design system sources the project registered (Figma, a Claude artifact, another Storybook, a tokens file, or anything readable by MCP, API or file). Checks component names and mapping, variants and properties, tokens for color, type and spacing, raw values that should be tokens, and with checking-ui the story screen against the design frame. Use when a delivery changes a component's look, variants or tokens, when the person asks whether something "matches the design", "follows the DS" or "uses the right tokens", or for the scheduled full sweep. Only for projects whose config has `ui` filled and at least one entry in `designSystem.sources`. Not for screenshots and console checks alone (checking-ui), recording proof (capturing-evidence), or logic-only changes.
---

# Checking the design system

The design system (DS) source is the reference the project agreed to follow. This skill finds where the code drifted from it and separates drift to fix from differences the team already accepted.

Read the settings with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get designSystem`:

- `sources`: a list of `{ kind, url?, file?, role }`. `kind` is `figma`, `claude-artifact`, `storybook` or `tokens`. `role` is `design-reference` (where the design comes from: what a component should look like) or `component-check` (where built components are checked, for example a public Storybook). An older `source` with `tokensFile` reads as one source with role `design-reference`.
- `styleGlobs`: which style files hold tokens and colors.
- `sweep`: how often the full sweep runs.

With an empty `sources` list or no `ui` settings, this skill does not apply.

## Scope

- **Per delivery:** only the components the delivery changed. A full check on every delivery costs time and reports drift nobody asked about.
- **Full sweep:** every component, at the frequency in `designSystem.sweep` (step 6).

## 1. Read the sources

Compare against the `design-reference` sources. Use a `component-check` source to see how built components look and behave today, not as the target. Open the reference for each source's `kind`; each one says how to read names, variants, tokens and frames from it:

- Figma: [references/figma.md](references/figma.md)
- Claude artifact: [references/claude-artifact.md](references/claude-artifact.md)
- Another Storybook: [references/storybook.md](references/storybook.md)
- Tokens file (another DS's tokens, or the project's own): [references/tokens.md](references/tokens.md)

Any other source (an MCP, an API, a file) follows the closest of these. If the source cannot be reached (no MCP installed, no access), say which and stop; guessing the DS from memory produces false findings.

## 2. Compare tokens

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/design-system/compare-tokens.mjs" --json
```

It compares the DS tokens (the `file` of the first source with `kind: "tokens"`, or `--tokens <file>` when you exported them from a source in step 1) with the CSS custom properties in `designSystem.styleGlobs`, and lists raw colors used where a token exists. Divergences already listed in a spec's "DS divergences" table are skipped. Exit 1 means new findings. For a delivery, keep only findings in the files it changed.

## 3. Compare components

For each changed component, check against the design reference:

- the component name and how it maps to the DS component (Code Connect or a mapping file, when the project has one);
- variants and properties: names, allowed values, defaults;
- tokens each variant uses (color, typography, spacing, radius).

Use the component's spec "Public API" section for the code side; it is shorter than reading the code and should match it.

## 4. Compare the screen

When the look changed beyond a token, run `checking-ui` on the complete story and compare the screenshot with the DS frame or example from step 1. Report concrete differences (a 4 px radius where the frame has 6 px), not impressions.

## 5. Sort each finding

- **Drift:** the code differs and nothing explains it. Recommend the fix.
- **Divergence:** the code differs on purpose. Whether to accept it is the person's call, so it becomes a numbered question with your recommendation (see the base rules on questions). Once accepted, record it in the "DS divergences" table of the spec of the subject it belongs to (typography in the typography spec, a field border in the field spec): what differs, why, since when. The story guide page shows that table, and later checks skip it.
- **Raw value instead of a token:** fix it when the person asked for fixes or the check runs inside a delivery; when they only asked whether the code follows the design system, list the exact replacement (file, raw value, token) with your recommendation and apply it on their yes. If it keeps happening, suggest a lint rule that bans raw colors, with its cost. Suggest, do not switch it on (base rule 3).

## 6. Full sweep

`designSystem.sweep` says how often. Ways to schedule it, cheapest first:

- on the person's machine: `/loop` or a Desktop scheduled task;
- in the cloud: a [routine](https://code.claude.com/docs/en/routines), which only works with GitHub repositories;
- with Bitbucket or another host: the local options or a scheduled pipeline job.

Setting up a schedule changes the person's environment or the pipeline, so propose it and wait for the yes. A sweep report lists only new findings, grouped by component.

## Report

Numbered findings, each: component, what differs, source value vs code value, recommended action (fix, accept as divergence, lint rule). Accepting a divergence goes in the same numbered list as a question. With no findings there is nothing to report (base rule 7).

## How to verify

- Every finding quotes the source value and the code value with its file and line.
- `compare-tokens.mjs` was run after the fixes and exits 0, or its remaining findings are questions to the person.
- Each accepted divergence appears in exactly one spec's "DS divergences" table.

## Examples

1. **Delivery changes the select's border.** Acceptance: only the select is compared; a new radius that differs from the Figma frame becomes either a fix or a numbered question with a recommendation; nothing is reported about other components.
2. **`compare-tokens.mjs` finds `#1a73e8` in `button.scss` where `--color-primary` exists.** Acceptance: the raw color is replaced by the token, the script reruns clean, and a lint rule is suggested only if raw colors show up repeatedly.
3. **Team keeps a 14 px body text where the DS says 16 px.** Acceptance: after the person accepts it, one row is added to the typography spec's "DS divergences" table, and the next run no longer reports it.

## Maintenance

- Sources: plugin spec, section "Verificação contra o design system"; [Figma on preventing drift](https://www.figma.com/blog/how-to-prevent-drift-in-your-design-system/); [Claude Code routines](https://code.claude.com/docs/en/routines).
- Written 2026-12-12.
- Known limits: the screen comparison is visual judgment unless the source offers pixel exports; routines need a GitHub repository; `compare-tokens.mjs` reads CSS custom properties only, so tokens defined in another form (JS objects, theme classes) need the source reference's manual steps.
