<!-- zero-friction:start -->
## Project docs (zero-friction)

- Specs: one folder per subject, `{{specs}}/<area>/<subject>/spec.md`, plus `glossary.md` next to it when the subject has terms of its own. Edit the existing spec; history is the table at its end.
- Cross-subject decisions (ADRs): `{{adr}}/`, linked from each affected spec.
- Glossary: `{{glossary}}` (project-wide terms and a generated index of the subject glossaries).
{{projectLines}}- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` and one `<block>.md` per block. Read them before continuing a delivery; `node .zero-friction/bin/zf.mjs status` lists them.
- Learned something about this project (a working command, a convention, a pitfall)? Write it in the project, not in memory kept on one machine: the stack skill's "This project" section under `.claude/skills/`, a "Project notes" section at the end of this file (created when the first note goes in), the subject's spec or an ADR.
- Settings and commands: `.zero-friction/config.json`; read values with `node .zero-friction/bin/zf.mjs config get <key>` or `config for <file>`.
- Worktrees, from any agent: `node .zero-friction/bin/zf.mjs wt create <name>` makes `{{worktreeDir}}/<name>` on branch `{{branchPrefix}}<name>` with its own ports, ignored files and install, and prints the folder: work there. `wt list`, `wt path <name>`, `wt remove <name>`; `node .zero-friction/bin/zf.mjs ports` prints this worktree's ports. A worktree another tool made (Codex app, `gemini --worktree`) gets ports and the install with `wt setup --tool <tool>` run inside it; so does one made by hand (`git worktree add`, `node_modules` symlinked), with `wt setup` once, because `pnpm exec` in a library folder there starts a `pnpm install`.
- Skills of the zero-friction plugin write commands as `node "${CLAUDE_PLUGIN_ROOT}/scripts/<folder>/<script>.mjs"`. Outside Claude Code (Codex, Gemini CLI, a terminal) the shell has no such variable: run `node .zero-friction/bin/zf.mjs <folder>/<script>.mjs` with the same arguments. `zf.mjs agents check` says whether Codex and Gemini CLI get the plugin's skills and hooks here.
{{referenceLines}}{{commandLines}}<!-- zero-friction:end -->
