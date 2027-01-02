---
name: writing-specs
description: Creates or edits the living spec of a subject (component, package, shared style) under paths.specs, with a dated History row per change. Use when a change alters a subject's behavior, API, build or a default, a small change needs its History line, or to write or update a spec. Not for cross-subject decisions (recording-decisions).
---

# Writing specs

A spec describes how one subject works today. It is read by whoever maintains the code and by the AI before changing it, so it holds current rules, not the story of requests. The story lives in one table at the end.

Not for delivery plans (planning-deliveries) or the library changelog (writing-changelogs).

## Find the spec first

The subject is the thing, not the request: "Button", not "Button accessibility"; "Text field", not "Outline border ticket". Before writing, look for the subject's spec in three ways (the one list; `handling-requests` and `picking-up-issues` link here):

1. By file: `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` lists in `specs` every spec whose `targets` match a file the change touches, with its glossary. This is the fastest and surest search when the specs declare targets.
2. By name: `Glob` `<paths.specs>/**/*<subject>*/spec.md`, and Grep the specs folder for the subject name, the file and folder names and the exported symbols the change touches.
3. By glossary: the index in `paths.glossary` maps terms to the subject glossaries; each spec sits next to its glossary.

Ignore anything under an `_retired/` folder: those subjects are gone (see Retiring a subject). Found → edit it. Not found → create it (below). A request is never a reason for a new spec file; one subject has exactly one spec.

## Language

Read `languages.specs` with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get languages.specs` (empty means the language the person writes in). The spec's text and its section titles are written in that language; this skill and the templates stay in English. An existing spec in another language keeps it when a change only adds to it, so the diff holds the change and nothing else; moving a spec to `languages.specs` is its own change, offered once, and covers the whole file, History included. Title mapping for the common cases:

| en | pt-BR |
|---|---|
| Behavior | Comportamento |
| Public API | API pública |
| Terms | Termos |
| Related | Relacionadas |
| DS divergences | Divergências do DS |
| Open questions | Perguntas em aberto |
| History | Histórico |
| Date / Change / Reason / Issue | Data / Mudança / Motivo / Issue |

For another language, translate the titles once and reuse the same words in every spec, so people and scripts such as `compare-tokens.mjs` (which reads the divergences table) find each section in the same place. Keep the section order of the template.

## Editing an existing spec

1. Change only the sections the request affects. Behavior holds the current rules, one per line; replace a rule that changed instead of adding "now X instead of Y".
2. Add one row at the end of the History table (format below) with the change, before the push, at any size, when the behaviour, the API, the build or a default changed; an internal refactor that keeps all four writes none, and the report says so in one line where `records.mjs` lists the spec. `records.mjs` reports the spec as `missing` until its History gains a row, and `ready.mjs` holds the push of a planned delivery while a record is missing (`delivering` step 1). While planning, before any code, edit only the sections. When a planned delivery closes, `close-plan.mjs` finds the row already written (by the issue key, or by the reason when there is no key), marks it `present` and prints a row only for a spec that still has none, so nothing is written twice.
3. A change that touches two subjects edits both specs, each with its own History row.
4. When the change answers a bullet of "Open questions", write the answer as a rule in Behavior or Public API and remove the bullet; remove the section when it is empty. The question's History row is the change's row.

For a small request, the only edit is usually the History row. If the default color changes and the Behavior or Public API section names the color, update that line too; nothing else.

## History row

```markdown
| 2026-12-12 | aria-label required when there is no visible text | screen readers announced only "button" | PRT-123 |
```

- Date of the change in `YYYY-MM-DD`.
- Change: one line, what is different now.
- Reason: one line, why. This is the part nobody can recover later from the diff. Take it from the request, the issue or the conversation; when none of them gives one, write what the change does for the people who use it ("darker default for better contrast" if contrast was mentioned, otherwise "requested default color change"). Never stop to ask only for a History reason: the person can edit the row when they review.
- Issue: the tracker key (`tracker.issuePattern`), also when the delivery is named otherwise and its branch or start branch carries the key (a worktree made from ACME-100); `-` only when no key exists.
- Each subject's row says what changed in that subject: the same sentence copied into several specs tells nobody what changed where. `records.mjs` counts a spec as done only when its History table gains a row, and names a row without the issue key and rows repeated across specs.
- Rows are appended at the bottom, oldest first. Past rows are never edited; a correction is a new row.
- When the change follows an ADR, the Change cell links it by its path in `paths.decisions` (default `docs/adr`): `lint moves to oxlint (docs/adr/0001-oxlint-instead-of-eslint.md)`.

## Creating a spec

Create the folder `<paths.specs>/<area>/<subject>/` in kebab-case and copy `${CLAUDE_PLUGIN_ROOT}/scripts/docs/templates/spec.md` into it as `spec.md`. The area is an existing folder under the specs path (by default `foundations`, `shared`, `components`, `packages`, `project`); pick the one its neighbors use, and create a new area only when none fits.

Describe what the subject does today, read from the code, not only the change being requested. A spec that holds only the new rule misleads the next reader into thinking that is all the subject does. Keep it short: the rules a maintainer needs, not a copy of the code. The requested change becomes the first History row (at the timing above); earlier history is unknown and is not invented.

- Fill `targets` in the front matter with the globs of the files the subject lives in (`libs/ui/src/lib/button/**`, `src/main/java/**/order/**`). With targets, `config.mjs for <file>` hands the spec and its glossary to the implementer and reviewer of any change to those files, so nobody has to search for it. Use folder globs, not single files, so a new file in the subject is covered; a shared spec lists the files of every subject that follows it. Leave the front matter out only for a project preference with no files of its own.
- Remove "Public API" when the subject has none.
- Remove "DS divergences" when `designSystem.sources` is empty.
- "Open questions" holds what the spec does not settle yet, one bullet each with the recommended answer (`asking-questions` decides what deserves one). Remove the section when there are none; never write a placeholder bullet.
- Terms of its own: create `glossary.md` next to the spec from `${CLAUDE_PLUGIN_ROOT}/scripts/docs/templates/subject-glossary.md` and keep the spec's "Terms" section as the link to it. No terms of its own: no `glossary.md`, and remove the "Terms" section. A term that means the same in the whole project goes in the global glossary's "Project-wide terms" instead.
- "Related" lists other specs as `<area>/<subject>/spec.md` and links the ADRs in `paths.decisions` that apply to the subject.
- After adding or changing a subject glossary, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" index` to rebuild the index of the global glossary. Never edit the index by hand.

Details and a filled example are in [references/spec-example.md](references/spec-example.md).

## Terms

A subject's `glossary.md` defines the words as this subject uses them; the spec's "Terms" section only links to it. When two subjects use one word differently (a button "variant" is not a theme "variant"), each meaning stays in its own subject glossary and the definition says so. The global glossary's index, rebuilt by `spec-layout.mjs index`, lists every term with links to the glossaries that define it, and a second table, "Same word, different meaning", puts side by side each meaning of a word that several subjects define. Read that table before using such a word in a spec, a plan or a message: say which meaning, or use the subject's name with it ("button variant"). When a term first appears in a message to the person, it gets half a sentence of explanation (base rule 1).

## DS divergences

When the code intentionally differs from the design system (the `design-reference` sources in `designSystem.sources`), record it in the spec of the subject the difference belongs to (a typography difference in the typography spec, a field border in the field spec):

```markdown
| Outline border instead of underline | Underline failed contrast on dark surfaces | 2026-12-12 |
```

`compare-tokens.mjs` skips divergences listed here, so recording one is what stops the check from repeating it. Only record a divergence the person accepted.

## Rules shared by several subjects

When a rule that lived in one spec now applies to more subjects (the outline border, first only on the text field, now on the select too):

1. Create or edit `<paths.specs>/shared/<thing>/spec.md` (for example `shared/form-field/spec.md`) with the same template, holding the rule.
2. Remove the rule from each subject spec and add a line in their "Related" section pointing to the shared spec.
3. The shared spec and each subject spec get a History row (with the change, as above).

This is not an ADR: it is one rule moving to a shared place. An ADR is for a decision that changes how several subjects are built (see `recording-decisions`).

## Retiring a subject

When a subject is removed or merged into another (the chip component is dropped, the tag covers both uses), its spec moves out of the way instead of being deleted, so the History stays readable:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" retire components/chip --reason "tag covers both uses" --replaced-by components/tag
```

It moves the folder to `<area>/_retired/<subject>/`, adds a History row with the reason (and the replacement), refreshes the glossary index, and prints the specs that still link to it. Update those links, or keep them on purpose and say so. Searches, the index, `config.mjs for` and the design system check skip `_retired/`. Retire only when the code of the subject is gone or the delivery removes it; a subject that only changes is edited, not retired.

## Verify

- `git status` shows one spec per subject touched and no new spec for a subject that already had one.
- Every spec is `<area>/<subject>/spec.md` and, unless it is a project preference, has `targets` that match its files (`config.mjs for <one of its files>` lists it); a `glossary.md` exists only next to a spec whose subject has terms of its own, and `spec-layout.mjs index` ran after it changed.
- After a small change or a closed delivery, every edited spec ends with a History row for it.
- Section titles match the language in `languages.specs`.

## Examples

1. Small: "change the button's default color" with `components/button/spec.md` present. → One History row added; Behavior's color line updated if it names the color. Acceptance: no new file under the specs folder.
2. "Text field and select both get the outline border." → `shared/form-field/spec.md` holds the rule, both specs point to it in Related, three History rows. Acceptance: no ADR file.
3. A new `date-picker` component with no spec, `languages.specs: "pt-BR"`. → New `components/date-picker/spec.md` describing current behavior, with Portuguese section titles and one History row. Acceptance: the spec covers what the component does today, not only the requested change.

## Maintenance

- Sources: `dev/SPEC.md` sections "Spec por assunto", "Glossário por spec", "Verificação contra o design system"; `scripts/docs/templates/spec.md`; spec targets and retirement from the 0.5.0 research (zero-friction: pesquisa de melhorias para a 0.4.x).
- Known limits: without `targets` the search for an existing spec is text search; a spec with an unusual name and no file references can be missed, so when in doubt list the area folder and read the candidates' first paragraph.
