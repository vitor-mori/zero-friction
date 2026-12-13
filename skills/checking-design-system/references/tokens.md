# A tokens file as the design system source

Used for a `designSystem.sources` entry with `kind: "tokens"`, and by the other sources once they export their tokens. The file is that entry's `file` (the project's own tokens, or another DS's tokens package); with several tokens entries, `compare-tokens.mjs` uses the first one.

## Formats

| Format | How to recognize it | What to pass to the script |
|---|---|---|
| Design Tokens (W3C DTCG) JSON | objects with `$value` and `$type` | the file as is, if the script reads it; otherwise flatten |
| Style Dictionary source | nested JSON with `value` | the built output (CSS variables or flat JSON) |
| CSS custom properties | `:root { --color-primary: ... }` | the file as is |
| SCSS or JS/TS constants | `$color-primary:` or `export const` | a flat `name → value` JSON you write to a temporary file |

Flatten by joining the path with `-` (`color.primary.500` → `color-primary-500`) so names match the CSS side.

## Run

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/design-system/compare-tokens.mjs" --tokens <file> --json
```

It reports tokens that exist in the source but differ or are missing in the styles under `designSystem.styleGlobs`, and raw colors used where a token exists. Exit 1 means new findings; divergences already in a spec's "DS divergences" table are skipped.

## Reading the result

- **Same name, different value:** drift, unless a spec records it as a divergence.
- **Missing in code:** fine when the project does not use that token; a finding only when a changed component should use it.
- **Raw value matching a token's value:** replace it with the token.
- **Raw value matching no token:** a question for the person (new token, or use the nearest one?), with your recommendation.

## Pitfalls

- Theme modes (light, dark) may live in separate files or selectors; compare each mode with its own selector.
- Aliases (`color-action: {color-primary-500}`) should be resolved before comparing values.
