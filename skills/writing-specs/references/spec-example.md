# A filled spec

The template is `scripts/docs/templates/spec.md`. This is what a short, finished spec looks like, with `languages.specs: "en"`, saved as `components/button/spec.md` with `components/button/glossary.md` next to it.

```markdown
---
targets:
  - libs/ui/src/lib/button/**
---

# Button

A clickable control that starts an action. It renders a native `<button>` and supports three visual variants and a loading state.

## Behavior

- Default variant is `primary`, color token `primary-600`.
- While `loading` is true, the button is disabled and shows a spinner in place of the icon.
- With no visible text, `aria-label` is required; the component throws in development when it is missing.

## Public API

- Inputs: `variant` (`primary` | `ghost` | `danger`), `loading` (boolean), `disabled` (boolean), `ariaLabel` (string).
- Events: `pressed` (fires on click and on Enter or Space).
- Tokens: `button-radius`, `button-padding-x`.

## Terms

[glossary.md](<glossary.md>)

## Related

- shared/focus-ring/spec.md: focus outline
- foundations/typography/spec.md: label size
- [0002-tokens-from-one-package](<../../../adr/0002-tokens-from-one-package.md>): where the color tokens come from

## DS divergences

| What differs | Why | Since |
|---|---|---|
| Ghost hover uses `neutral-100` instead of `neutral-50` | `neutral-50` was invisible on white cards | 2026-10-03 |

## History

| Date | Change | Reason | Issue |
|---|---|---|---|
| 2026-10-03 | Ghost hover moved to `neutral-100` | hover invisible on white cards | PRT-98 |
| 2026-12-12 | aria-label required when there is no visible text | screen readers announced only "button" | PRT-123 |
```

And `components/button/glossary.md`:

```markdown
# Terms: Button

- variant: the button's visual style. Not the same as a theme variant (see foundations/color/glossary.md).
```

What to notice:

- The first paragraph says what the subject is and does today.
- Behavior is a list of current rules. The History explains how they got there.
- The divergence lives here because it is about the button, not about the color foundation.
- The "Terms" section is only a link; a subject with no terms of its own has no `glossary.md` and no "Terms" section.
- No section holds request text, task lists or status; those belong to the delivery plan, which is deleted when the delivery closes.

## The same headings in pt-BR

```markdown
# Botão

## Comportamento
## API pública
## Termos
[glossary.md](<glossary.md>)
## Relacionadas
## Divergências do DS
| O que difere | Por quê | Desde |
## Histórico
| Data | Mudança | Motivo | Issue |
```
