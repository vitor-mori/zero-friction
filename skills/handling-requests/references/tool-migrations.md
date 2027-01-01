# Tool migrations

The detail of SKILL.md section 1, step 8: a request that swaps or migrates a tool (a builder or executor, a test runner, a linter, a bundler, a framework major).

When the request swaps or migrates a tool (a builder or executor, a test runner, a linter, a bundler, a framework major), read what is installed before choosing how: the versions in the manifest and lockfile, and, in a workspace run by an orchestrator, the orchestrator plugin's own executors, generators and migrations in `node_modules` (in Nx, `node_modules/@nx/<plugin>/executors.json`, `generators.json` and `migrations.json`). An executor that wraps the tool and a converter generator come before hand edits, and the official migration (`nx migrate`, `ng update --name <migration>`) before rewriting files yourself. A stack skill's facts can be older than the installed packages (`config.mjs for` marks an outdated copy with `outdatedSkills`; read the plugin copy it names): the installed packages win. Then run `researching` for what changed in the tool's current version, because a migration is a practice that moves. A migration that other projects will follow, or that sets a workspace convention, starts a decision record in its first delivery whatever the size (`recording-decisions`, "Who records it, and when"); later deliveries of the series link it.

The questions such a migration leaves open (scope, the path, what consumers get, shared files) are listed in `asking-questions`.

## The package before and after

When a library's build or packaging changes, the package is the public surface too: build it before and after and compare what `npm pack --dry-run` lists, the manifest (`dependencies`, `peerDependencies`, `main`, `types`, `exports`, `sideEffects`) and the `.d.ts` output. Every manifest difference is a decision, not a detail: list each one, say whether a consumer can notice it (a dropped `tslib`, a new `main`, types moved into a shared chunk), and ask before closing (medium: one of the questions). Whether it needs a changelog entry follows from that answer.
