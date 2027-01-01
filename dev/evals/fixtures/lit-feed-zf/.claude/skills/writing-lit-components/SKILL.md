---
name: writing-lit-components
description: Guides writing and reviewing the Lit components of the team feed (Lit 3.3). Use when a change touches src/**/*.ts or the person mentions a component, the feed list or an item. Not for the WebSocket protocol itself (designing-apis) or accessibility reviews (making-uis-accessible).
paths:
  - "src/**/*.ts"
---

# Writing Lit components

## Rules

- One component per folder under `src/`, decorators from `lit/decorators.js`, static `styles`.

## Caveats

- **Rendering thousands of elements:** each element has its own shadow root; a list that renders every item keeps all of them in the DOM and slows down past a few hundred. Check: render the list with 5,000 items in a test and measure, or use `@lit-labs/virtualizer` (`<lit-virtualizer>`) for long lists.
- **Styles inside templates:** a `<style>` with expressions is re-parsed on every update. Check: grep templates for `<style>` with `${`; use static styles and a class or a CSS custom property instead.
- **Keys in lists:** items that move or hold state need `repeat(items, (i) => i.id, ...)`. Check: grep `.map(` in templates over data that is reordered.

## This project

- Feed messages arrive in `src/socket/feed-socket.ts`; the list is `src/feed-list/feed-list.ts`.
- Tests: `npm test` (node --test).

## Maintenance

- Sources: https://lit.dev/docs/templates/lists (read 2027-01-01), @lit-labs/virtualizer 2.1.1 README (2025-07-11, old).
- Written 2027-01-01 by setup.
