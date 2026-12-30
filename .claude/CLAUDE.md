# zero-friction (plugin repo)

- Layout: README.md "Layout". Plugin parts in agents/, skills/, workflows/, hooks/, stacks/; scripts by context in scripts/<context>/ with their templates; dev/ only for working on the plugin.
- Outputs of work on the plugin (EDD rounds, logs, snapshots, patches) go to the work folder in dev/README.md (ZF_WORK_DIR, or the system temp), never in the repo and never as folders or .log files next to the clone. run-local.mjs picks the folder by itself; do not pass --out.
- Every change to the plugin is held against dev/PRINCIPLES.md: which principle it serves, whether a gate, question or step it adds for the person is earned, whether a script could do it, what it removes or loosens, and what it reports as a limitation. Improving also means taking away what holds without need, not only adding.
- Before a commit: `npm test`, `node scripts/friction/lint-skill.mjs skills agents stacks`, `claude plugin validate . --strict`.
