---
name: recording-decisions
description: Records a decision that changes how several subjects are built (an architecture decision record, ADR) in paths.decisions and links the affected specs. Use for cross-subject choices (ESLint to oxlint, signals over RxJS), an ADR, or to write down why. Not for one subject's decision (writing-specs).
---

# Recording decisions

An ADR (architecture decision record: a short file that says what was decided and why) earns its place only when the decision changes how several subjects are done. Everything else is cheaper and easier to find in the History of the subject's spec, which is where a reader of that subject looks.

Not for a visual rule shared by a few components (writing-specs, a shared spec) or delivery tasks.

## Is it an ADR?

| Decision | Where it goes |
|---|---|
| Lint moves from ESLint to oxlint | ADR, because every package's tooling changes |
| Oxlint runs first and ESLint stays only for what oxlint cannot check (templates, type-aware rules) | ADR, because every package's lint follows the split and nobody guesses why there are two linters |
| Libraries build with `@nx/angular:library` instead of ng-packagr | ADR, written by the first library that moves; the others link it |
| The workspace needs Nx 24.2 or newer | Not a record of its own: the version lives only in `package.json` and the lockfile; the ADR that needs it says so in its Consequences ("requires Nx 24.2+, the first with `@nx/angular:library`") |
| How to call the new executor (options, where entry points go) | The stack skill's "This project" section, not an ADR |
| Signals instead of RxJS for local state | ADR, because every component's state code changes |
| Token names follow `<category>-<role>-<step>` | ADR, because every subject that uses tokens follows it |
| The select's radius is 4 px | History row in the select spec |
| Text field and select share the outline border | `shared/form-field/spec.md`, both specs point to it; not an ADR |
| The button's default color changes | History row in the button spec |

Two tests, in order.

1. **Where:** name the subjects whose specs would change. One subject → History row. A rule shared by a few subjects → shared spec. A way of working that applies across subjects → go to test 2. When unsure, prefer the History row; an ADR can be written later when a second subject needs the same decision.
2. **Worth a record:** write the ADR only when all three hold. **Hard to reverse:** undoing it means touching many files or migrating data. **Surprising without context:** someone new would ask "why is it like this?" and the code does not answer. **A real trade-off:** there was a credible alternative and something was given up for this choice. Missing one, the rule goes into the project-preference spec (`project/conventions/spec.md` or similar) as a line in Behavior, with a History row, and no ADR. This keeps the ADR folder short enough that people read it.

## Who records it, and when

The flow, not the person, notices that a record is due:

- **A delivery that starts a series.** A tool swap or migration that will reach more than one project (a builder, a linter, a test runner, a framework major), or a workspace convention set by one delivery, gets its ADR in that first delivery, whatever its size. Such a swap passes test 2 by definition: it is hard to reverse across projects, a newcomer asks why, and the tool it replaced is the trade-off. The deliveries after it link the same ADR instead of writing their own. `handling-requests` names it in the path line ("…and a decision record, since the other libraries follow"). Two parallel deliveries of the same series agree on which one writes it, like any shared file (`status.mjs` lists the siblings).
- **A decision already in place with no record.** When a delivery, setup or a review meets a workspace-wide choice that passes test 2 and has no ADR (two linters split by what each covers, a builder every library uses), offer the ADR once, as a suggestion with its cost (one file, written from what the code and the config show, with the reason asked only if the code cannot tell). It is written after the yes and never blocks the delivery.
- **A gap in another repository of the organization.** When the work needs something a package from another repository of the same organization lacks (`checks/component-home.mjs` says `organization`), the workaround the project uses meanwhile and the issue asked for there go in one decision record, superseded when the issue lands. It follows the same yes as any record nobody asked for.
- **Who decided.** The ADR names the person as having decided only the choices they made in their own words (an answer to a numbered question, a request). A choice the session made while working (a token's access, which branches use a service, a count or a timeout) is written with `Status: proposed`; never attribute it to the person. `ready.mjs` lists it as the person's item when the delivery writes it or names it on the Decisions line, until it is `accepted` or `rejected`, or the plan says `Decided: <adr> stays proposed (<who>, date)`; a later delivery whose spec only links it gets a check, not the question again. A `Kept proposed: <who>, <date>` line in the ADR answers it for every delivery.
- **Where each part goes.** Why it was decided: the ADR. How to use it day to day: the stack skill's "This project" section, which links the ADR. The minimum version a decision depends on goes in that ADR's Consequences ("requires Nx 24.2+"). The installed version lives only in the manifest and lockfile; stack skills and specs copy neither, since a version copied into prose goes stale (a skill that still said "Nx 24.1" in a workspace on 24.2.1 led two deliveries to the wrong executor).

## Writing the ADR

1. Find the folder and the next number: `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" next-adr --for <a file the decision touches>` prints both (a published library may set its own `decisions`; every other project uses `paths.decisions`, default `docs/adr`), counting the working tree and every local branch, and names a number used twice.
2. Copy `${CLAUDE_PLUGIN_ROOT}/scripts/docs/templates/decision.md` to `<paths.decisions>/NNNN-<kebab-title>.md`.
3. Fill it in the language of `languages.specs` (section titles included):
   - Context: why a decision was needed, naming the subjects it crosses.
   - Decision: one to three sentences, starting with what was chosen ("We use oxlint before ESLint for every package").
   - Alternatives: the one or two options that were weighed, a line each with why they lost. This is the trade-off of test 2; an ADR without it was not one.
   - Consequences: one line per affected subject, linking its spec.
4. Keep it under a page; most fit in fifteen lines. Research that led to it (sources, benchmarks) goes as links, not as copied text.

## Pointing the specs to it

Each affected spec (`<paths.specs>/<area>/<subject>/spec.md`) gets, through `writing-specs`, a line in its "Related" section linking the ADR, and a History row whose Change cell links it by its path in `paths.decisions` (default `docs/adr`):

```markdown
| 2026-12-12 | lint moves to oxlint (docs/adr/0001-oxlint-instead-of-eslint.md) | faster lint, one tool for JS and TS | - |
```

A project-preference spec (for example `project/conventions/spec.md`) gets the rule itself in its Behavior section, so the current rule is readable without opening the ADR.

## Changing a past decision

ADRs are not edited after they are accepted. Write a new ADR whose Context says which one it replaces, and change only the old one's `Status:` line to `superseded by NNNN`. The affected specs get History rows pointing to the new ADR, and every spec and skill that states or cites the old rule is updated in the same change.

## Verify

- The ADR file exists with a unique number (`next-adr` names none used twice) and every affected spec links it from "Related" and has a History row linking it.
- `records.mjs` shows no `decision link` item missing (the links the ADR and its specs owe each other) and each `decision follow-up` item (a spec or skill that links or cites a changed ADR) read and updated where its text no longer holds.
- The ADR names the alternatives it weighed and passes the three checks of test 2.
- No ADR was written for a single subject: `Grep` the new ADR's Consequences; one subject listed means it should have been a History row.

## Examples

1. "We're moving from ESLint to oxlint." → `docs/adr/0001-oxlint-instead-of-eslint.md`, History rows in the specs of every subject whose tooling or rules change, config commands updated by the delivery. Acceptance: one ADR, each affected spec links it.
2. "Make the select's radius 4 px." → No ADR; one History row in the select spec. Acceptance: nothing under the decisions folder changes.
3. "Migrate the build of lib `lattice` to the new library builder." in a workspace with three ng-packagr libraries and no ADR on it. → The first delivery writes `NNNN-libraries-build-with-nx-angular-library.md` (context: ng-packagr deprecated with Angular 22.3; decision: `@nx/angular:library` through Nx's converter; alternatives: `@angular/build:library` directly, staying on ng-packagr; consequences: one line per library, "requires Nx 24.2+"); the stack skill's "This project" links it; no installed version is copied into the stack skill or specs. Acceptance: the second library's delivery links the same ADR and writes none.
4. "The outline border should apply to the select too." → Rule moves to `shared/form-field/spec.md`, both specs point to it. Acceptance: no ADR file.

## Maintenance

- Sources: `dev/SPEC.md` sections "ADR só para o que cruza assuntos" and "Documentação viva"; `scripts/docs/templates/decision.md`; [mattpocock/skills](https://github.com/mattpocock/skills) (ADR only when hard to reverse, surprising without context and the result of a real trade-off; a few sentences each); [MADR](https://adr.github.io/madr/) minimal template (context, decision, options).
- Known limits: the cross-subject test is judgment; the reviewer's "Public API and docs" lens is where a wrongly placed ADR gets caught.
