# Accessibility checklist

## Contents

- [Criteria that matter most in agent-written UI](#criteria-that-matter-most-in-agent-written-ui)
- [New in WCAG 2.2](#new-in-wcag-22)
- [Per component](#per-component)
- [Keyboard walk](#keyboard-walk)
- [Law and contracts](#law-and-contracts)

## Criteria that matter most in agent-written UI

Ordered by how often they failed in the 2026 study of agent-built sites (Huq et al.), then by how many people they block.

| Criterion | What it asks | Typical failure an agent makes |
|---|---|---|
| 1.4.3 Contrast (Minimum), AA | 4.5:1 text, 3:1 large text | light gray secondary text, white text on a mid brand color, placeholder as hint |
| 4.1.2 Name, Role, Value, A | every control exposes what it is, its name and state | `<div (click)>`, icon button without a name, custom toggle without `aria-pressed` or `aria-checked` |
| 1.3.1 Info and Relationships, A | structure in the markup, not only in the look | bold text instead of headings, a grid of divs instead of a table, radio buttons without a group label |
| 2.5.3 Label in Name, A | the accessible name contains the visible text | `aria-label="close dialog"` on a button that says "Cancelar" |
| 3.1.1 Language of Page, A | `lang` on `<html>` | missing, or `en` in a Portuguese app |
| 2.1.1 Keyboard, A | everything works from the keyboard | hover-only menus, drag-only reorder, click handlers on non-focusable elements |
| 1.1.1 Non-text Content, A | text alternative | `alt` missing or the file name, charts and SVG icons without a name |
| 1.4.11 Non-text Contrast, AA | 3:1 for UI parts and graphics | input borders, focus rings, chart lines, toggle tracks |
| 2.4.7 Focus Visible, AA | focus can be seen | `outline: none` with nothing in its place |
| 3.3.1 / 3.3.2 Error Identification, Labels, A | errors in text, labels present | red border only, placeholder-only fields |
| 4.1.3 Status Messages, AA | status announced without moving focus | toast with no live region, "saved" that only appears |

## New in WCAG 2.2

- **2.4.11 Focus Not Obscured (Minimum), AA:** the focused element is not fully hidden by sticky headers, footers, banners. Fix with `scroll-padding-top` equal to the sticky header height.
- **2.4.13 Focus Appearance, AAA:** focus indicator at least 2px around and 3:1 against unfocused state. Worth doing anyway; it costs one style.
- **2.5.7 Dragging Movements, AA:** every drag has a single-pointer alternative (buttons to move up and down, a menu "move to").
- **2.5.8 Target Size (Minimum), AA:** 24 by 24 CSS px, or enough spacing; inline links in text are exempt.
- **3.2.6 Consistent Help, A:** help (contact, chat, FAQ link) is in the same place on every page that has it.
- **3.3.7 Redundant Entry, A:** do not ask again for what was entered earlier in the same process; prefill or let the person pick it.
- **3.3.8 Accessible Authentication (Minimum), AA:** no cognitive test to log in; allow paste and password managers, offer a non-puzzle alternative to a CAPTCHA.
- **4.1.1 Parsing** was removed in 2.2; duplicate ids still break `aria-labelledby`, so keep them unique anyway.

## Per component

Patterns follow the ARIA Authoring Practices Guide; prefer the native element or the UI library's accessible component when it exists.

- **Dialog:** native `<dialog>` with `showModal()`, or `role="dialog"` plus `aria-modal="true"` and `aria-labelledby`; focus inside on open, trapped while open, Escape closes, focus back to the trigger on close; the page behind is inert.
- **Menu or dropdown of actions:** a button with `aria-expanded` and `aria-controls`; arrow keys move, Escape closes and returns focus. A list of links for navigation is a `<nav>` with a list, not `role="menu"`.
- **Tabs:** `role="tablist"`, `tab`, `tabpanel`; arrow keys between tabs, Tab into the panel; `aria-selected` on the active tab.
- **Combobox / autocomplete:** `role="combobox"` with `aria-expanded`, `aria-activedescendant` or roving focus, results count announced in a polite live region.
- **Accordion:** headings that contain buttons with `aria-expanded`; or `<details>`/`<summary>`.
- **Data table:** `<table>`, `<caption>`, `<th scope>`; sortable columns are buttons inside the header with `aria-sort` on the `<th>`; row actions name the row.
- **Toast / snackbar:** live region present from page load; does not steal focus; stays long enough or until dismissed when it has an action (2.2.1).
- **Charts:** a title and a short summary as text, a data table or a "view as table" toggle, series distinguished by more than color, focusable data points only when they carry interaction.
- **Icons:** decorative icons `aria-hidden="true"`; an icon that is the only content of a control gives the control its name.
- **Custom select, switch, slider:** native first; otherwise the APG pattern with its full keyboard model, which is long, so a native element or a tested library component is almost always cheaper.

## Keyboard walk

1. Start above the changed area; press Tab until past it. Every interactive element gets focus, in reading order, with a visible ring, never hidden under a sticky part.
2. Operate each: Enter and Space on buttons, Enter on links, arrows inside composite widgets, Escape on anything that opens.
3. Open and close each overlay; focus goes in and comes back.
4. Trigger each error and each async result; the message is read where focus is, or announced.
5. Zoom to 200% and 400%; nothing overlaps or needs horizontal scrolling to read.

Describe what happened at each step in the report, so the person can repeat it.

## Law and contracts

- **Brazil:** Lei Brasileira de Inclusão (13.146/2015, art. 63) requires accessible sites for companies headquartered or with representation in Brazil and for public bodies; ABNT NBR 17225 (March 2025) is the technical reference, aligned with WCAG; eMAG applies to the federal government.
- **European Union:** the European Accessibility Act applies since 28 June 2025 to many consumer services (e-commerce, banking, transport, e-books); the harmonized standard EN 301 549 points to WCAG level AA.
- **United States:** ADA case law for public sites; Section 508 for federal agencies and their vendors; the 2024 DOJ rule sets WCAG 2.1 AA for state and local governments.

This is orientation, not legal advice: when the person needs to know whether a law applies, say what it covers and suggest asking the company's legal team.
