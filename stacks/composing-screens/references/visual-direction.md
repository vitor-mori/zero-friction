# Visual direction when there is no design system

Use only when the project has no design system sources and no component library. Otherwise the design system is the direction.

## Method

1. **Read the product, not the trend.** Who uses it, for what job, in what setting (a clinic tablet, a trader's second monitor, a teenager's phone). The visual choices come from that subject: a legal product can borrow from print, a developer tool from terminals, a children's app from picture books.
2. **Offer two or three directions in one question,** each in one line with its type pairing, palette and feel, and a recommendation. Example: "1. Editorial: serif headings, warm off-white, ink accents. 2. Technical: mono labels, cool grays, one signal color. 3. Friendly: rounded sans, soft pastels, generous spacing. Recommended: 2, because the users are analysts."
3. **Write the choice as tokens** before the first component: color roles (background, surface, text, muted text, primary, danger, success, border, focus) with each text and background pair checked by `contrast.mjs`; a type scale (one or two families, 5 to 7 sizes); a spacing scale; radius; shadows; motion durations.
4. **Build with the tokens only.** Every later screen reuses them; a new value is a token change, not a one-off.

## Defaults that read as generic

Avoid unless the person picks them on purpose: purple-to-blue gradients, a centered hero with a big number and three stat cards, glassmorphism everywhere, the same system sans-serif for everything, emoji as icons, every corner fully rounded.

## Choices that tend to work

- **Type:** one family for text and one with character for headings, or a single family with strong weight contrast. Body text 16px or more, line length under about 75 characters, line height around 1.5.
- **Color:** mostly neutrals, one primary used sparingly for actions, semantic colors only for meaning. Design the dark theme from the roles, not by inverting.
- **Space:** more than feels necessary between groups, less inside them.
- **Motion:** short (150 to 250 ms) and purposeful, with `prefers-reduced-motion` respected (`making-uis-accessible`).
