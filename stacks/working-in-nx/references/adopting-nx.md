# Adopting Nx in an existing repo

Facts from the Nx 24 docs, checked 2026-12-12; `--aiAgents` and the MCP line re-checked 2026-12-23 against Nx 24.2.1. Adoption changes shared config and package scripts, so it is proposed with its cost and run only after the person's yes (base rule 3).

## Contents

- [Package-based vs integrated](#package-based-vs-integrated)
- [What to propose](#what-to-propose)
- [Steps](#steps)
- [After init: first tuning](#after-init-first-tuning)
- [Moving code in](#moving-code-in)

## Package-based vs integrated

Older docs and blog posts split repos into "package-based" (projects linked through `package.json` workspaces, often nested `node_modules`), "integrated" (projects linked through TypeScript imports and path aliases) and "standalone" (one app). Since Nx 20 the docs call that split no longer useful: each Nx feature (caching, plugins, generators, boundaries) is switched on on its own. When the person asks "package-based or integrated?", answer with the features they want, not a repo style.

## What to propose

`npx nx@latest init` asks for **minimum** or **guided** setup:

| | Minimum | Guided |
| --- | --- | --- |
| Creates `nx.json` | yes | yes |
| Adds `nx` to root devDependencies | yes | yes |
| Adds Nx cache dirs to `.gitignore` | only if `.gitignore` exists | same |
| Single project: adds `"nx": {}` to `package.json` | yes | yes |
| Asks which scripts depend on others, are cacheable, and what they output; writes `targetDefaults` | no (you add `cache: true` yourself) | yes |
| Detects tools and offers plugins (inferred tasks) | no | yes, asks before rewriting package scripts |

Cost to state: one new devDependency, an `nx.json`, possibly rewritten `package.json` scripts (they then call plugin targets such as `next:build`), and a cache folder in `~/.nx`. Nothing leaves the machine unless Nx Cloud is chosen; that choice belongs to `tuning-pipelines`.

Non-interactive form, once the answers are known (flags from the commands reference):

```bash
npx nx@latest init --interactive=false --plugins=skip --cacheable=build,test,lint --aiAgents=none
```

`--plugins` takes `skip`, `all`, or a list such as `@nx/vite,@nx/eslint`; `--nxCloud` sets up Nx Cloud; `--aiAgents` sets up `claude`, `codex` or `opencode`, or `none`; other agent names only get a warning (Nx 24.2.1). Recommend `--aiAgents=none` inside a zero-friction project and add the Nx tools on their own afterwards (see "Official MCP server" in SKILL.md), so the diff to `.claude/settings.json` and `.gitignore` is reviewed as its own step.

## Steps

1. **Baseline before Nx.** Time the current full build and test (`time npm run build`, or the project's script) and write the numbers down.
2. **Branch** and run `npx nx@latest init` with the agreed mode and flags.
3. **Review the diff:** `nx.json`, root `package.json` (devDependency, rewritten scripts, `nx` blocks), `.gitignore`. Undo script rewrites the team did not want; `nx add <plugin> --updatePackageScripts=false` keeps scripts as they were for plugins added later.
4. **See what Nx found:** `npx nx show projects`, then `npx nx show project <name>` for one project of each kind. Check that inferred targets match the scripts people run today.
5. **Wrap scripts no plugin covers** so they go through the cache: `"test": "nx exec -- node ./run-tests.js"`, with `cache`, `inputs` and `outputs` in the package's `nx.targets` block when the defaults do not fit.
6. **Prove the cache:** run the main command twice (`npx nx run-many -t build`); the second run should read every task from cache.
7. **Compare with the baseline** (cold and warm) and put the numbers in the PR description.
8. **Add plugins one at a time** later with `npx nx add @nx/<tool>`, each in its own PR, checking `nx show project` after each.

## After init: first tuning

- Add `namedInputs` (`default`, `production`, `sharedGlobals`) and `targetDefaults` for `build`, `test`, `lint` as in `references/caching.md` of this skill. Do this after the first measurement, so the gain is visible.
- Set `defaultBase` in `nx.json` when the base branch is not `main`.
- Add `tags` to projects before turning on boundary rules: under the rule, a project without tags cannot depend on any other project unless all tags are allowed (`*`).
- Add the Nx tools if the person wants them: on Nx 24.2 or newer, the Nx plugin through `npx nx configure-ai-agents --agents claude --no-interactive`, which bundles the MCP server; on older versions, `claude mcp add nx-mcp npx nx mcp`. Not both.

## Moving code in

- Another repository into the workspace with history: `nx import` (command name taken from the page title and index, not read in full) ([Import an existing project](https://nx.dev/docs/kb/import-project), [Preserving git histories](https://nx.dev/docs/kb/preserving-git-histories)). Both pages were listed but not read for this pack; read them before running.
- Turborepo users: the docs have a dedicated guide ([Migrating from Turborepo](https://nx.dev/docs/guides/adopting-nx/from-turborepo)), not read for this pack.

Sources: [Add to an existing project](https://nx.dev/docs/getting-started/start-with-existing-project), [Adding Nx to a monorepo](https://nx.dev/docs/kb/adding-to-monorepo), [Adding Nx to an existing project](https://nx.dev/docs/kb/adding-to-existing-project), [Integrated vs package-based (deprecated)](https://nx.dev/docs/reference/deprecated/integrated-vs-package-based), [Inferred tasks](https://nx.dev/docs/concepts/inferred-tasks), [Nx commands](https://nx.dev/docs/reference/nx-commands).
