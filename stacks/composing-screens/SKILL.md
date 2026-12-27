---
name: composing-screens
description: Guides composing screens and components so they hold up beyond the happy path. Covers reusing the design system's components and tokens before writing new ones, every state a screen has (loading, empty, error, partial, offline, success), forms that help people finish, layout that survives long text, translation, small and large screens, component APIs built by composition instead of boolean props, interaction feedback, and, only when the project has no design system, choosing a deliberate visual direction instead of a generic look. Use when a change creates or reshapes a screen, page, form, dialog, list, card or reusable component, or the person asks for a new UI, a redesign, a layout or "make it look good". Not for accessibility rules and checks (making-uis-accessible), load speed (keeping-pages-fast), comparing with the design source (checking-design-system), or stories (writing-stories).
---

# Composing screens

A screen that an agent writes usually shows the success state with short sample data at one width. Real use brings slow networks, empty accounts, errors, names three times longer than the mock, another language and a phone. This skill makes those cases part of the first version, because adding them later means reworking the layout.

The project's own design system and patterns win over everything here. Read "This project" and `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get designSystem` first; what follows fills the gaps and is offered as a suggestion where the project does something else (base rule 3).

## Compose from what exists

1. **Look before writing.** Search the project's component library, the design system sources and similar screens for the pieces you need (`researching`, code first). A new button, card or modal next to an existing one is the most common drift, and `checking-design-system` will flag it later anyway.
2. **Tokens, not values.** Colors, spacing, radius, type sizes and shadows come from the tokens or CSS custom properties the project defines. A raw `#3b82f6` or `13px` is a finding unless the spec's "DS divergences" table lists it.
3. **A component that almost fits is grown, not copied.** Chips, menus, pickers and lists drawn by hand next to the library's own are the drift reviews find most. Where the component lives decides the next step; `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/component-home.mjs" <package or tag>` says which, from the repository and `reuse.orgScopes`:
   - **Same workspace:** use it. When it lacks what the screen needs, ask the person in one question whether it should grow (a new input, a variant), with your recommendation, and do not draw a copy meanwhile.
   - **Another repository of the same organization:** use it as it is and draft an issue there for what is missing, with the project's `reuse.requestSkill` when it names one (a skill for the team's tracker), else in your reply. The issue is filed only on the person's yes. Offer a decision record (`recording-decisions`) for the gap and its workaround until the issue lands, written after their yes.
   - **An outside package:** a small workaround in the project's own code, named as one, and an issue drafted for its maintainers.
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/checks/reinvented.mjs"` names classes in the change that read like one of the project's components (`model-chip` next to `mk-chip`) in files that do not use it; the exit gate shows each once.
4. **Before a new component, compare.** List the components the project already has and ask of each candidate whether its inputs, variants or projected content already do the job (a framed block with a title and text is a card, not a new "observation"). A new component is kept only when none fits; the report names the one compared and why. The exit gate names each new component once with that list (`checks/reinvented.mjs`), and the reviewer blocks one that duplicates an existing component. Reuse can be present and still done badly (the card's style copied into another component's folder, a sibling component where the existing one served, a framework feature for extending left unused): [references/reuse.md](references/reuse.md) has who owns a look and how each framework builds on a component.
5. **When a piece is missing,** build it the way the library builds its components (same folder shape, same API style, a story) and say in the reply that it may belong in the design system.
6. **Styles belong to a component or to the foundation library.** A rule lives in the style file of the component that uses it; rules several components share either become a component (when they describe a piece of the user interface) or go to the design system's foundation library (`designSystem.stylesHome`), as a mixin or a class the components import. Moving rules into that library, or changing other components to use them, goes beyond the task: ask the person first, and when the library lives in another repository or package, follow step 3. A shared style file beside the components spreads rules no component owns; `checks/new-units.mjs` names one.

## Every state

For each view that loads or changes data, decide what each state shows before writing markup. Details and wording tips are in [references/states-and-forms.md](references/states-and-forms.md).

| State | Show |
|---|---|
| Loading | skeleton in the shape of the content for waits over about a second; nothing for very short waits, so the screen does not flicker |
| Empty | why it is empty and the next step (a button to create the first item), not a blank area |
| Error | what failed in plain words, what the person can do (retry, fix the input, contact), and keep what they already typed |
| Partial | the part that loaded, with the failed part marked, instead of failing the whole screen |
| Offline or slow | state the last update time when data may be stale |
| Success | confirm the result where the person is looking; for destructive actions, offer undo instead of a confirm dialog when the action can be reversed |

## Layout that survives real content

- **Long and translated text:** labels 30 to 50 percent longer in German or Portuguese than in English; names with 60 characters; numbers in the locale's format. Wrap by default; truncate only where the full text is reachable (tooltip that is also focusable, details view).
- **Responsive from content:** stack on narrow screens, use the space on wide ones; container queries for components that live in columns of different widths. Test at the project's viewports (`ui.viewports`) and at 320px.
- **One primary action per view,** visually distinct; secondary actions quieter; destructive actions apart from the primary one.
- **Alignment and rhythm** from the spacing scale; related things closer than unrelated things. Spacing grows with the level of grouping (items in a row < rows in a group < groups in a section), and inside one container its padding and the gap between its rows are the same step. Edges line up where they can; nothing is stretched to fill space it does not need. Details in [references/spacing-and-scroll.md](references/spacing-and-scroll.md).
- **Stable size:** a control that appears on hover, focus or a state (a remove button, a badge) takes space that was already reserved, so the header or row around it does not change size.
- **One scroll area per screen,** the content region under the fixed chrome; cards and panels inside it grow with their content instead of scrolling on their own (a long timeline is the usual exception), and nothing scrolls sideways.

## Component APIs

Detail with examples is in [references/component-apis.md](references/component-apis.md).

- **Composition over boolean props.** When a component gains `showIcon`, `isCompact`, `hasFooter`, `variant2`, split it into parts the caller assembles (compound components, slots, content projection), so each new need is a new arrangement and not a new flag.
- **Controlled and uncontrolled:** state lives in the component until a parent needs it, then the component accepts it from outside with the same names.
- **Small, explicit public surface:** every input is part of the public contract, so removing or renaming one is a breaking change for `writing-changelogs`.

## When there is no design system

Only when `designSystem.sources` is empty and the project has no component library, before writing the first screen, settle a direction with the person in one short question (`asking-questions`) instead of the default look agents fall back to (centered hero, purple gradient, three stat cards, the same sans-serif everywhere). The method and the choices to offer are in [references/visual-direction.md](references/visual-direction.md). Record the answer in "This project" as tokens, so every later screen uses the same choices.

## Suggestions

- **Stories for each state** (loading, empty, error, long content) next to the success story. Cost: a few minutes per component; the workshop then shows the states the reviewer would otherwise imagine.
- **A pseudo-locale or long-string mode** in development that doubles text length, to catch layouts that break in translation. Cost: a small i18n setting.
- **Shared empty, error and skeleton components** when three screens already hand-roll them (rule of three, `extracting-generators`). Cost: one refactor delivery.

## This project

<!-- setup: design system sources and component library path, or "none" with the visual direction chosen -->
<!-- setup: two or three files that show how a screen is put together here (a page, a form, a list with its states) -->
<!-- setup: how the project shows loading, empty and error today (shared components or per screen) -->
<!-- setup: i18n library and locales, viewports that matter, suggestions declined -->

## Examples

1. **"Create the orders list page"** in a project with a component library. Acceptance: the page uses the library's table, empty-state and skeleton components and the spacing tokens, shows loading, empty (with a "create order" action), error (with retry) and success, wraps long customer names, and no new color value appears.
2. **"Add a 'compact' option to the card"** where the card already has three boolean props. Acceptance: the reply offers composition (header, body, footer parts the caller assembles) with its cost, implements what the person picks, and keeps existing callers working.
3. **"Build a landing page for the app"** in a new project with no design system. Acceptance: one short question with two or three directions that fit the product (each with type, palette and feel), the chosen one written as tokens, and the page built with them.

## Maintenance

- Sources, checked 2026-12-23: [Vercel web interface guidelines](https://github.com/vercel-labs/web-interface-guidelines) (read for categories; its skill fetches rules from the network at review time, which this pack avoids), [Vercel composition patterns](https://github.com/vercel-labs/agent-skills), [Anthropic frontend-design skill](https://www.skills.sh/anthropics/skills/frontend-design), [addyosmani frontend-ui-engineering](https://github.com/addyosmani/agent-skills), [Nielsen Norman Group on empty states and skeleton screens](https://www.nngroup.com/articles/skeleton-screens/).
- Known limits: the length growth of translated text varies by language and string; the "about a second" threshold for showing a loader is a common rule of thumb, not a standard.
- Re-check when the project adopts or changes a design system, and when the UI framework changes its composition model (slots, snippets, content projection).
