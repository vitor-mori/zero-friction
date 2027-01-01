# Scripts as Nx targets

Read by `working-in-nx` when a script the team runs by hand should get Nx's cache and dependency order.

A script the team runs by hand (`node scripts/gen-icons.mjs`, a codegen, a docs build) gets Nx's cache and dependency order only when it is a target. In a JS workspace, a package.json script becomes a target as soon as the package has an `"nx": {}` block; to cache it, give it inputs and outputs there:

```json
"scripts": { "icons": "node ./scripts/gen-icons.mjs" },
"nx": { "targets": { "icons": { "cache": true, "inputs": ["{projectRoot}/icons/**/*.svg", "{projectRoot}/scripts/gen-icons.mjs"], "outputs": ["{projectRoot}/src/generated/icons"] } } }
```

- Outside JS (a Gradle, Python or shell step), write the target in `project.json` with `nx:run-commands` and the same inputs and outputs.
- `"cache": false` for anything with a side effect (deploy, publish, a database migration), because a replay skips it.
- A step other targets need first goes into their `dependsOn` (`"build": { "dependsOn": ["icons"] }`), so nobody has to remember to run it.
- Prefer `nx:run-commands` and inferred targets to an old dedicated executor: recent Nx majors removed or deprecated several, so check `npx nx show project <name>` before copying one from an old guide.
- Prove it like any cache change: run the target twice, the second run comes from cache, then edit one input and it runs again.

Offer it when a script runs more than once a day or other targets wait on it. Cost: one block per script, and inputs that miss a file give a stale result.
