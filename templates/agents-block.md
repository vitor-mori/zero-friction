<!-- zero-friction:start -->
## Project docs (zero-friction)

- Specs: one folder per subject, `docs/specs/<area>/<subject>/spec.md`, plus `glossary.md` next to it when the subject has terms of its own. Edit the existing spec; history is the table at its end.
- Cross-subject decisions (ADRs): `docs/adr/`, linked from each affected spec.
- Glossary: `docs/GLOSSARY.md` (project-wide terms and a generated index of the subject glossaries).
- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` and one `<block>.md` per block. Read them before continuing a delivery; `node <plugin>/scripts/delivery/status.mjs` lists them.
- Settings and commands: `.zero-friction/config.json`; read values with `node <plugin>/scripts/config/config.mjs get <key>` or `for <file>`.
<!-- zero-friction:end -->
