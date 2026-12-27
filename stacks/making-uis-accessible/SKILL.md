---
name: making-uis-accessible
description: Guides building and reviewing user interfaces that people with disabilities can use, to WCAG 2.2 level AA (the level of ABNT NBR 17225, the European Accessibility Act and most contracts) or the level the project sets. Covers semantics and names, keyboard and focus, contrast measured by script, forms and errors, target size, motion, dynamic content, images and charts, and checking with axe and a keyboard walk. Use when a change adds or alters a screen, component, form, dialog, menu, color or style in any UI stack (web, Angular, React, Vue, Flutter), or the person mentions accessibility, a11y, WCAG, screen reader, keyboard, contrast or focus. Not for composing layouts and screen states (composing-screens), load time and Core Web Vitals (keeping-pages-fast), comparing with the design system source (checking-design-system), or taking screenshots (checking-ui).
---

# Making UIs accessible

Agents write UI that works for the person who looks at it with a mouse and fails for everyone else. A 2026 study of 90 sites built by coding agents found none fully accessible: contrast failed in every one, and missing names, broken structure, unlabeled controls and keyboard traps followed. The same study found that a checklist alone moved the score a little and cost functional correctness, while a skill that ran scripts for its checks cut contrast failures by two thirds. So this skill measures before it claims, keeps each fix inside the change being made, and leaves the existing tests to prove nothing else broke.

The target is the one in "This project" (WCAG 2.2 AA unless it says otherwise). WCAG 2.2 is also ISO/IEC 40500:2025, and the Brazilian ABNT NBR 17225 (2025) follows the same success criteria. Fix what the change touches; list what is already broken around it as findings with their cost, never as a silent sweep (base rule 3).

## Build it right

The criteria behind each rule and the details per component type (dialog, menu, tabs, combobox, table, chart) are in [references/checklist.md](references/checklist.md).

- **Native element first.** `<button>`, `<a href>`, `<input>`, `<select>`, `<dialog>`, `<details>` carry role, name, keyboard and focus for free. A clickable `<div>` needs all of them added by hand and usually misses one. ARIA only fills what HTML cannot say, and a wrong role is worse than none.
- **Every control has a name that matches what is seen.** Visible label tied to the input (`<label for>`, or wrapping); icon-only buttons get `aria-label` (or visually hidden text) that starts with the visible text when there is any (WCAG 2.5.3). Placeholder is not a label.
- **Structure people can jump through.** One `<h1>`, headings in order, landmarks (`<header>`, `<nav>`, `<main>`, `<footer>`), lists as lists, tables with `<th>` and `scope`. `lang` on `<html>`, and on any passage in another language.
- **Keyboard reaches and operates everything,** in the order the screen reads, with no trap. Focus is always visible (do not remove the outline without a replacement of at least 3:1 contrast) and never hidden behind a sticky header or a cookie banner (2.4.11, new in 2.2).
- **Focus moves on purpose.** Opening a dialog moves focus into it and closing returns it to the trigger; a route change or a new view moves focus to its heading; a deleted row moves focus to a neighbor, not to the top of the page.
- **Contrast by number, not by eye:** 4.5:1 for text, 3:1 for large text (24px, or 18.66px bold), 3:1 for icons, borders of inputs, focus rings and chart lines. Run `contrast.mjs` (below) on every new color pair, including hover, disabled-looking-but-active, placeholder and dark theme.
- **Color is never the only signal.** An error, a required field, a status or a chart series also has text, an icon or a pattern.
- **Targets at least 24 by 24 CSS pixels,** or spaced so a 24px circle around each does not overlap another (2.5.8, new in 2.2). Anything done by dragging also has a single-pointer way (2.5.7).
- **Forms:** errors named in text next to the field and linked with `aria-describedby`, focus moved to the first error or a summary, `autocomplete` on personal data fields, no asking twice for what the person already typed in the same flow (3.3.7), and no puzzle or memory test to log in without an alternative (3.3.8).
- **Dynamic content is announced.** Toasts, async results and validation messages go into a live region that exists before the text arrives (`role="status"` polite, `role="alert"` only for what interrupts). Loading states say what is loading.
- **Motion respects `prefers-reduced-motion`;** nothing flashes more than three times a second; carousels and auto-updating content can be paused.
- **Images and media:** `alt` that says what the image is for (empty `alt=""` for decoration), captions for video, a text alternative or table for charts.
- **Zoom and reflow:** the screen works at 400% zoom and 320px width without horizontal scrolling for text, and text spacing can be increased without cutting content.

In Flutter, the same rules go through `Semantics`, `MergeSemantics`, `ExcludeSemantics`, `Tooltip` and `FocusTraversalGroup`; check with `flutter test` and `meetsGuideline(textContrastGuideline)`, `androidTapTargetGuideline` and `labeledTapTargetGuideline`.

## Check it

1. **Contrast:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/contrast.mjs" <fg> <bg> [--size large|ui]` for one pair, or `--pairs pairs.json --css <tokens.css>` to check token names (`var(--primary)`) as the code uses them. Exit 1 lists each failing pair with its ratio.
2. **Automatic rules:** the project's own check first (Storybook's a11y addon in the story tests, an e2e test with axe, `eslint-plugin-jsx-a11y`, angular-eslint `templateAccessibility`). Without one, `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/a11y-scan.mjs" --story <id>` or `--url <url>` runs axe-core through the project's Playwright; exit 3 means one of them is missing, which is a suggestion to the person, not an install.
3. **Keyboard walk** of what changed: Tab through it, operate it with Enter, Space, arrows and Escape, and say what happened. Automatic rules catch a minority of problems; focus order, traps, names that do not make sense and announcements only show up here.
4. **Regression:** run the project's tests for the touched files after the fixes, because accessibility edits (a `<div>` becoming a `<button>`, a new wrapper element) break selectors and styles.

Report each finding as: what fails, the WCAG criterion, who it blocks (keyboard user, screen reader user, low vision), and the fix with its size. A violation the change introduced is fixed in the change; silencing the rule is not a fix.

## Suggestions

Offer each with its cost and record the answer in "This project"; skip what the project already does.

- **An automatic check on every UI test run** (Storybook a11y addon with `test: 'error'`, `@axe-core/playwright` in e2e, `jsx-a11y` or angular-eslint template rules). Cost: a dev dependency and fixing the violations it finds the first time, usually a few hours per library.
- **Contrast pairs of the design tokens in a file** checked by `contrast.mjs --pairs` in CI, so a token change cannot break contrast unnoticed. Cost: writing the pairs once.
- **An accessibility statement page** with the conformance level and a contact, which the EAA expects for consumer services sold in the EU. Cost: an afternoon, plus keeping it true.
- **A manual pass with a screen reader** (NVDA on Windows, VoiceOver on macOS and iOS, TalkBack on Android) before a big release. Cost: an hour per main flow.

## This project

<!-- setup: target level (WCAG 2.2 AA by default) and why: law (EAA, LBI and ABNT NBR 17225, Section 508), contract, or the team's choice -->
<!-- setup: the checks the project already runs (addon, axe in e2e, lint rules) and their commands -->
<!-- setup: the design tokens file for contrast pairs, if any, and the themes to check (light, dark, high contrast) -->
<!-- setup: known exceptions the team accepted, with the reason, and suggestions declined -->

## Examples

1. **"Add a delete icon button to each row"**. Acceptance: a `<button>` with an `aria-label` that names the row ("Excluir pedido 4512"), a target of at least 24px, a visible focus ring with 3:1 contrast checked by `contrast.mjs`, focus moved to the next row after deletion, and the row tests passing.
2. **"Make the secondary text lighter, #999 on white"**. Acceptance: `contrast.mjs '#999' '#fff'` shows 2.85:1, below 4.5:1; the reply says so with the number and offers the lightest gray that passes (#767676, 4.54:1) instead of applying #999.
3. **"Review the signup form"** in a project with no automated check. Acceptance: findings with criterion and who they block (for example a password rule shown only in red, 1.4.1), the keyboard walk described, and adding axe offered as a suggestion with its cost; no dependency installed.

## Maintenance

- Sources, checked 2026-12-23: [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and its [Portuguese translation](https://www.w3.org/Translations/WCAG22-pt-BR-20250327/), [WCAG 2.2 as ISO/IEC 40500:2025](https://www.w3.org/WAI/news/2025-10-21/wcag22-iso) (2025-10-21, old but still accurate), [WCAG 3 history](https://www.w3.org/standards/history/wcag-3.0) (latest Working Draft 2026-09-10), [What's new in WCAG 2.2](https://www.w3.org/WAI/standards-guidelines/wcag/new-in-22/), [ARIA Authoring Practices](https://www.w3.org/WAI/ARIA/apg/), [ABNT NBR 17225 announcement](https://teletime.com.br/11/03/2025/abnt-lanca-norma-para-aprimorar-a-acessibilidade-de-sites/) (2025-03-11, old; a CGI.br note of June 2026 shows no revision), [axe-core rules](https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md), [Deque on axe-core 4.14.0](https://www.deque.com/blog/find-label-in-name-issues-in-every-scan-with-axe-core-4-14-0/) (2026-10-22; latest axe-core 4.14.1 of 2026-11-16 and @axe-core/playwright 4.14.1 of 2026-11-24, from npm, re-read 2026-12-27), [Huq et al., "Can Vibe Coding Produce Accessible Websites", 2026](https://arxiv.org/pdf/2611.29822), [addyosmani/agent-skills accessibility-engineering](https://github.com/addyosmani/agent-skills).
- Known limits: the share of WCAG problems automatic tools find varies by study and site, so no number is quoted here; whether the project's own Storybook or e2e setup runs axe with the 2.2 tags is checked per project; axe-core 4.14.0+ runs `label-content-name-mismatch` (2.5.3 Label in Name) by default and adds EN 301 549 v4 tags to `target-size`, so violation counts can rise after an upgrade without any UI change; WCAG 3 is a Working Draft (latest 2026-09-10) and changes nothing yet.
- Re-check when WCAG 3 reaches Candidate Recommendation, when axe-core adds or retires 2.2 rules, and when ABNT revises NBR 17225.
