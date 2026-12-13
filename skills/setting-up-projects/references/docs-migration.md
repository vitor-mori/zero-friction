# Docs migration

## Contents

- [Formats and how they map](#formats-and-how-they-map)
- [The three choices](#the-three-choices)
- [Showing the mapping](#showing-the-mapping)
- [Applying it](#applying-it)
- [Flat specs from an earlier setup](#flat-specs-from-an-earlier-setup)

Nothing in the project changes before the person's yes to the mapping. `migrate-docs.mjs --plan` writes only `.zero-friction/migration.json`, and runs only after the person chose "migrate" in the briefing.

## Formats and how they map

| Format | Signals | Becomes |
|---|---|---|
| OpenSpec | `openspec/specs/`, `openspec/changes/`, `openspec/changes/archive/` | Each capability spec becomes the spec of its subject; open changes become delivery plans; archived changes become History rows dated from their folder |
| mattpocock | `.scratch/<feature>/spec.md`, `issues/`, `GLOSSARY.md` or `CONTEXT.md`, `docs/adr/` | Specs of the same subject merge into one; terms used by one subject move to that subject's `glossary.md`; an ADR about one subject becomes a History row; finished tickets are deleted |
| Spec Kit | `.specify/`, `specs/NNN-<feature>/` | `constitution.md` becomes project rules (`docs/specs/project/conventions/spec.md`); feature specs merge by subject |
| Custom or another plugin | folders such as `spec`, `requirements`, `adr`, `decisions`, `glossary`, `docs` | Show a sample of each group and ask what it is (briefing item 11) before proposing a mapping |
| None | nothing found | Empty structure |

Merging is the point: one subject, one spec. Five OpenSpec changes about the button become one `components/button/spec.md` with five History rows, not five files. Each subject gets its own folder, `docs/specs/<area>/<subject>/spec.md`, with `glossary.md` next to it only when the subject has terms of its own.

## The three choices

- **Migrate:** the old docs become the new format, in a PR of their own, so the setup PR stays small and the migration can be reviewed alone.
- **Keep as reference:** the old docs stay where they are; agents read them for context and write new docs only in the new format.
- **Leave alone:** the plugin ignores them.

## Showing the mapping

After `--plan`, read `.zero-friction/migration.json` (entries `{source, target, kind}`). Spec targets come as `docs/specs/<subject>/spec.md`: the person picks the area, so propose one per subject (from the neighbors, or `components`, `shared`, `foundations`, `packages`, `project`) and write `docs/specs/<area>/<subject>/spec.md` into the target once agreed. Describe it grouped by what happens, with counts and a few names, not as raw JSON:

> **Become specs (9):** `openspec/specs/button/spec.md` → `docs/specs/components/button/spec.md`, … (and 7 more).
> **Become History rows (15):** the archived changes, each as one dated row in the spec of its subject; for example "2026-03-04 · ghost variant added" in `components/button/spec.md`.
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
3. Verify: every `target` exists; no `source` remains except `keep` entries; each new spec has the sections of `scripts/docs/templates/spec.md` with headings in `languages.specs`; `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/status.mjs"` lists the migrated plans.
4. Terms imported into `paths.glossary` that belong to one subject move to that subject's `glossary.md` (from `scripts/docs/templates/subject-glossary.md`), and its spec's "Terms" section links to it. Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" index` rebuilds the glossary index.
5. Delete `.zero-friction/migration.json`, commit, and hand the branch to `delivering`.

## Flat specs from an earlier setup

Specs written before the folder-per-subject layout sit at `<paths.specs>/<area>/<subject>.md`; `detect-docs.mjs --json` counts them in `counts.flatSpecs`, and a setup rerun offers the move in the briefing.

1. `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" plan` lists each spec and where it goes; it writes nothing. Show the list grouped by area, with counts.
2. After the yes, on a new branch: `spec-layout.mjs migrate`. It moves each spec to `<area>/<subject>/spec.md`, moves its "Terms" section into `glossary.md` next to it (leaving the link in the spec), rewrites links in `docs/` and `AGENTS.md`, and rebuilds the glossary index.
3. Verify: `spec-layout.mjs plan` lists nothing and every link in `docs/` still resolves. Commit and hand the branch to `delivering`, in its own PR.
