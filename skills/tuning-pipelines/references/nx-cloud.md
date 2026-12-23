# Nx Cloud, step by step

For Nx workspaces whose owner said yes to Nx Cloud. Commands and option names change between Nx versions; check the linked docs for the installed version before running them. Each step is a separate PR, measured against the baseline table. Facts re-checked 2026-12-23 against Nx 24.2.1 and the pages listed under each step.

## Plans and cost

Read 2026-12-23 from [pricing](https://nx.dev/pricing) and [credits pricing](https://nx.dev/ci/reference/credits-pricing); plans change often, so check before deciding.

- **Hobby (with your own CI):** free, 50K credits a month, 5 contributors, 10 concurrent CI connections. A pipeline execution costs 500 credits, so about 100 bare runs a month. Workers cost 5 to 40 credits a minute by size; self-healing is charged per token.
- **Team:** $29 a month.
- **Nx Cloud CI** (public beta since 2026-12-14, a free CI Hobby tier with $30 of usage and 25 workers) runs pipelines itself, but only for repositories on github.com. It does not apply to Bitbucket or other hosts.

State the plan, the expected credits per month from the baseline table (runs per month times credits per run, plus worker minutes) and what leaves the repository (cache artifacts, logs) in the proposal.

## 1. Connect the workspace

```bash
npx nx@latest connect
```

It creates the workspace in Nx Cloud and writes its id to `nx.json`. Remote caching works from the next run. Cost: the plan's price; cache artifacts and run logs are stored by Nx Cloud.

## 2. Affected runs in CI

```bash
npx nx affected -t lint typecheck test build
```

The base commit must be the last successful main-branch run, not the previous commit (on GitHub Actions, `nrwl/nx-set-shas` sets it). Order targets so cheap checks run first.

**Bitbucket Pipelines.** The official example ([Bitbucket Pipelines](https://nx.dev/ci/monorepo-ci-bitbucket-pipelines), 2026-12-03) uses `clone: depth: full`, sets `export NX_BRANCH=$BITBUCKET_PR_ID` on PRs (or `$BITBUCKET_BRANCH` on main), starts workers with `npx nx-cloud start-workers` (step 3), and runs `nx affected --base=origin/main` on PRs and `--base=HEAD~1` on main. `HEAD~1` is the previous commit, not the last successful run, so a failed main build is not retried by the next one; say so when proposing it. `npx nx g @nx/workspace:ci-workflow --ci=bitbucket-pipelines` writes a starting file ([bring your own CI](https://nx.dev/docs/kb/bring-your-own-ci), 2026-12-10).

## 3. Distribute tasks

Nx Cloud calls the machines that run distributed tasks "workers". The current form ([CI commands](https://nx.dev/docs/reference/nx-cloud/ci-commands), [migrate to ci config](https://nx.dev/docs/kb/migrate-to-ci-config), 2026-12-03):

```bash
npx nx-cloud start-workers
```

It reads `.nx/pipelines/ci.yaml` (fallback `.nx/workflows/ci.yaml`), where a `workers` entry sets how many workers of which size run; copy the exact shape of that entry from the migrate page for the installed version. Pick the count and size from the baseline table, not by default.

- `.nx/ci-config.yaml` is deprecated; move it to `ci.yaml`.
- `start-ci-run` still exists but does not read `ci.yaml`; its flag is now `--stop-workers-after`.
- `start-nx-agents` is a deprecated alias.
- `stop-all-workers` at the end of the pipeline is no longer needed.

## 4. Atomizer (split tests and e2e per file)

Playwright and Cypress targets are split per file by default; Jest, Vitest and Gradle are split when `ciTargetName` is set in the plugin options. The split targets are `e2e-ci` and `e2e-ci--<file>`; run `e2e-ci` in CI instead of the whole suite, so each file becomes its own cached task. Per-file `@nx-depends-on` and `@nx-ignore-server-inputs` comments need Nx 24; `@nx-depends-on` with atomized Vitest needs 24.1. Spreading the files over machines needs Workers (step 3); without them the split still caches per file. See [split and cache e2e tests](https://nx.dev/docs/features/ci-features/split-and-cache-e2e-tests) (read 2026-12-23).

## 5. Ultracache

Ultracache records the files a task actually reads and reuses work across runs ([remote cache](https://nx.dev/docs/features/ci-features/remote-cache.md), undated; [Ultracache and Nx versions](https://nx.dev/docs/kb/ultracache-nx-versions), 2026-11-26; both read 2026-12-23):

- It needs Nx 24.0.0 or newer and Nx Cloud Workers. CI machines you run yourself, manual distribution included, record nothing; they only reuse recordings that Workers made.
- New workspaces have it on, but it acts only on Workers. Existing workspaces turn it on in the Nx Cloud workspace settings.
- `NX_CLOUD_ULTRACACHE_MODE` takes `on`, `warn`, `error` or `off`; a target opts out with `ultracache.mode: off`. `ultracache.includeUnstableFiles` needs 24.1. Nx 24.0 renamed `ignoredReads`/`ignoredWrites` to `ignoreReads`/`ignoreWrites`. Shared settings live in `.nx/workflows/ultracache-config.yaml`.
- On Bitbucket (or any CI you run yourself) it helps only when the pipeline runs `nx-cloud start-workers`; offer it after step 3, not before.

Local runs still hash from the declared inputs, so the local cache setup in the `working-in-nx` stack skill still matters.

## 6. Self-healing CI

Add the fix step at the end of the pipeline so it runs on failure:

```bash
npx nx fix-ci
```

It must run even when earlier steps fail (on Bitbucket, in `after-script`; on GitHub Actions, `if: always()`). It works with GitHub, GitLab, Azure DevOps and Bitbucket (Nx Cloud 2026.01 release notes), needs the VCS integration and the workspace setting turned on, and does not run on Windows ([self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci.md), read 2026-12-23). Nx Cloud reads the failure and proposes a fix that someone accepts or rejects; `npx nx apply-locally <fix-id>` applies a proposed fix on the local checkout. Proposed fixes are code changes, so the team decides who reviews them. Cost: tokens on the plan's credits.

## 7. Read status from a session

The [Nx MCP](https://nx.dev/docs/reference/nx-mcp) reads the pipeline status of the current branch, which `delivering` uses while following a PR. On Nx 24.2 or newer it comes with the Nx Claude Code plugin (`nx-cloud@nx-plugins` when connected); see "Official MCP server" in `working-in-nx`. Whether its CI tools read Bitbucket pipelines was not confirmed.
