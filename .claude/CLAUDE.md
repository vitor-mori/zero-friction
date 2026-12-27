# zero-friction (plugin repo)

- Layout: README.md "Layout". Plugin parts in agents/, skills/, workflows/, hooks/, stacks/; scripts by context in scripts/<context>/ with their templates; dev/ only for working on the plugin.
- Outputs of work on the plugin (EDD rounds, logs, snapshots, patches) go to the work folder in dev/README.md (ZF_WORK_DIR, or the system temp), never in the repo and never as folders or .log files next to the clone. run-local.mjs picks the folder by itself; do not pass --out.
- Before a commit: `npm test`, `node scripts/friction/lint-skill.mjs skills agents stacks`, `claude plugin validate . --strict`.
