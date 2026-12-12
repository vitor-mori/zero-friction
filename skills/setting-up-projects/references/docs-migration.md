# Docs migration

## Contents

- [Formats and how they map](#formats-and-how-they-map)
- [The three choices](#the-three-choices)
- [Showing the mapping](#showing-the-mapping)
- [Applying it](#applying-it)

Nothing in the project changes before the person's yes to the mapping. `migrate-docs.mjs --plan` writes only `.zero-friction/migration.json`, and runs only after the person chose "migrate" in the briefing.

## Formats and how they map

| Format | Signals | Becomes |
|---|---|---|
| OpenSpec | `openspec/specs/`, `openspec/changes/`, `openspec/changes/archive/` | Each capability spec becomes the spec of its subject; open changes become delivery plans; archived changes become History rows dated from their folder |
| mattpocock | `.scratch/<feature>/spec.md`, `issues/`, `GLOSSARY.md` or `CONTEXT.md`, `docs/adr/` | Specs of the same subject merge into one; terms move to the spec where they are used; an ADR about one subject becomes a History row; finished tickets are deleted |
| Spec Kit | `.specify/`, `specs/NNN-<feature>/` | `constitution.md` becomes project rules (`docs/specs/project/`); feature specs merge by subject |
| Custom or another plugin | folders such as `spec`, `requirements`, `adr`, `decisions`, `glossary`, `docs` | Show a sample of each group and ask what it is (briefing item 11) before proposing a mapping |
| None | nothing found | Empty structure |

Merging is the point: one subject, one spec. Five OpenSpec changes about the button become one `components/button.md` with five History rows, not five files.

## The three choices

- **Migrate:** the old docs become the new format, in a PR of their own, so the setup PR stays small and the migration can be reviewed alone.
- **Keep as reference:** the old docs stay where they are; agents read them for context and write new docs only in the new format.
- **Leave alone:** the plugin ignores them.

## Showing the mapping

After `--plan`, read `.zero-friction/migration.json` (entries `{source, target, kind}`) and describe it grouped by what happens, with counts and a few names, not as raw JSON:

> **Become specs (9):** `openspec/specs/button/spec.md` → `docs/specs/components/button.md`, … (and 7 more).
> **Become History rows (15):** the archived changes, each as one dated row in the spec of its subject; for example "2026-03-04 · ghost variant added" in `components/button.md`.
> **Become delivery plans (2):** `add-select-search`, `outline-border`.
> **Become decisions (1):** `0003-signals.md`, because it changes how several subjects are written.
> **Deleted (4):** finished tickets in `issues/`; their content is already in History.
> **Kept as is (1):** `openspec/project.md`.
>
> Anything to change? Reply yes to apply, or tell me which entry to move.

Point out entries the script was unsure about (two sources merged into one target, a `kind` guessed from the file name) so the person checks those first.

## Applying it

1. Apply the person's corrections by editing the entries in `.zero-friction/migration.json`; allowed kinds are `spec`, `history`, `plan`, `decision`, `glossary`, `delete` and `keep`.
2. On a new branch: `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/migrate-docs.mjs" --apply`.
3. Verify: every `target` exists; no `source` remains except `keep` entries; each new spec has the sections of `templates/spec.md` with headings in `languages.specs`; `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs"` lists the migrated plans.
4. Delete `.zero-friction/migration.json`, commit, and hand the branch to `delivering`.
