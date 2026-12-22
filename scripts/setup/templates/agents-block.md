<!-- zero-friction:start -->
## Project docs (zero-friction)

- Specs: one folder per subject, `{{specs}}/<area>/<subject>/spec.md`, plus `glossary.md` next to it when the subject has terms of its own. Edit the existing spec; history is the table at its end.
- Cross-subject decisions (ADRs): `{{adr}}/`, linked from each affected spec.
- Glossary: `{{glossary}}` (project-wide terms and a generated index of the subject glossaries).
{{projectLines}}- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` and one `<block>.md` per block. Read them before continuing a delivery; `node <plugin>/scripts/delivery/status.mjs` lists them.
- Learned something about this project (a working command, a convention, a pitfall)? Write it in the project, not in memory kept on one machine: the stack skill's "This project" section under `.claude/skills/`, a "Project notes" section at the end of this file (created when the first note goes in), the subject's spec or an ADR.
- Settings and commands: `.zero-friction/config.json`; read values with `node <plugin>/scripts/config/config.mjs get <key>` or `for <file>`.
{{referenceLines}}{{commandLines}}<!-- zero-friction:end -->
