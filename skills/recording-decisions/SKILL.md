---
name: recording-decisions
description: Records a decision that changes how several subjects are built (an architecture decision record, ADR) in paths.decisions (default docs/adr/NNNN-<title>.md) and points each affected spec to it from its Related section and its History. Use for cross-subject choices such as swapping ESLint for oxlint, adopting signals instead of RxJS for local state, or a token naming pattern, or when the person asks for an ADR. Not for a decision about one subject (that is a History row, see writing-specs), not for a visual rule shared by a few components (that moves to shared/<thing>/spec.md), and not for delivery tasks.
---

# Recording decisions

An ADR (architecture decision record: a short file that says what was decided and why) earns its place only when the decision changes how several subjects are done. Everything else is cheaper and easier to find in the History of the subject's spec, which is where a reader of that subject looks.

## Is it an ADR?

| Decision | Where it goes |
|---|---|
| Lint moves from ESLint to oxlint | ADR, because every package's tooling changes |
| Signals instead of RxJS for local state | ADR, because every component's state code changes |
| Token names follow `<category>-<role>-<step>` | ADR, because every subject that uses tokens follows it |
| The select's radius is 4 px | History row in the select spec |
| Text field and select share the outline border | `shared/form-field/spec.md`, both specs point to it; not an ADR |
| The button's default color changes | History row in the button spec |

Two tests, in order.

1. **Where:** name the subjects whose specs would change. One subject → History row. A rule shared by a few subjects → shared spec. A way of working that applies across subjects → go to test 2. When unsure, prefer the History row; an ADR can be written later when a second subject needs the same decision.
2. **Worth a record:** write the ADR only when all three hold. **Hard to reverse:** undoing it means touching many files or migrating data. **Surprising without context:** someone new would ask "why is it like this?" and the code does not answer. **A real trade-off:** there was a credible alternative and something was given up for this choice. Missing one, the rule goes into the project-preference spec (`project/conventions/spec.md` or similar) as a line in Behavior, with a History row, and no ADR. This keeps the ADR folder short enough that people read it.

## Writing the ADR

1. Find the folder and the next number. The folder is `decisions` from `config.mjs for <a file the decision touches>`: a published library with decisions of its own can set its own `decisions` in its project entry; every other project uses the global `paths.decisions` (default `docs/adr`). List that folder and take the highest `NNNN` plus one, four digits. Check no other file already uses that number; duplicated numbers make links ambiguous.
2. Copy `${CLAUDE_PLUGIN_ROOT}/scripts/docs/templates/decision.md` to `<paths.decisions>/NNNN-<kebab-title>.md`.
3. Fill it in the language of `languages.specs` (section titles included):
   - Context: why a decision was needed, naming the subjects it crosses.
   - Decision: one to three sentences, starting with what was chosen ("We use oxlint before ESLint for every package").
   - Alternatives: the one or two options that were weighed, a line each with why they lost. This is the trade-off of test 2; an ADR without it was not one.
   - Consequences: one line per affected subject, linking its spec.
4. Keep it under a page; most fit in fifteen lines. Research that led to it (sources, benchmarks) goes as links, not as copied text.

## Pointing the specs to it

Each affected spec (`<paths.specs>/<area>/<subject>/spec.md`) gets, through `writing-specs`, a line in its "Related" section linking the ADR, and a History row whose Change cell links it:

```markdown
| 2026-12-12 | lint moves to oxlint (decisions/0001-oxlint-instead-of-eslint.md) | faster lint, one tool for JS and TS | - |
```

A project-preference spec (for example `project/conventions/spec.md`) gets the rule itself in its Behavior section, so the current rule is readable without opening the ADR.

## Changing a past decision

ADRs are not edited after they are accepted. Write a new ADR whose Context says which one it replaces, and change only the old one's `Status:` line to `superseded by NNNN`. The affected specs get History rows pointing to the new ADR.

## Verify

- The ADR file exists with a unique number and every affected spec links it from "Related" and has a History row linking it.
- The ADR names the alternatives it weighed and passes the three checks of test 2.
- No ADR was written for a single subject: `Grep` the new ADR's Consequences; one subject listed means it should have been a History row.

## Examples

1. "We're moving from ESLint to oxlint." → `docs/adr/0001-oxlint-instead-of-eslint.md`, History rows in the specs of every subject whose tooling or rules change, config commands updated by the delivery. Acceptance: one ADR, each affected spec links it.
2. "Make the select's radius 4 px." → No ADR; one History row in the select spec. Acceptance: nothing under the decisions folder changes.
3. "The outline border should apply to the select too." → Rule moves to `shared/form-field/spec.md`, both specs point to it. Acceptance: no ADR file.

## Maintenance

- Sources: `dev/SPEC.md` sections "ADR só para o que cruza assuntos" and "Documentação viva"; `scripts/docs/templates/decision.md`; [mattpocock/skills](https://github.com/mattpocock/skills) (ADR only when hard to reverse, surprising without context and the result of a real trade-off; a few sentences each); [MADR](https://adr.github.io/madr/) minimal template (context, decision, options).
- Date: 2026-12-13.
- Known limits: the cross-subject test is judgment; the reviewer's "Public API and docs" lens is where a wrongly placed ADR gets caught.
