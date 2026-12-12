# Nx Cloud, step by step

For Nx workspaces whose owner said yes to Nx Cloud. Commands and option names change between Nx versions; check the linked docs for the installed version before running them. Each step is a separate PR, measured against the baseline table.

## 1. Connect the workspace

```bash
npx nx connect
```

It creates the workspace in Nx Cloud and writes its id to `nx.json`. Remote caching works from the next run. Cost: the plan's price; cache artifacts and run logs are stored by Nx Cloud.

## 2. Affected runs in CI

```bash
npx nx affected -t lint typecheck test build
```

The base commit must be the last successful main-branch run, not the previous commit (on GitHub Actions, `nrwl/nx-set-shas` sets it). Order targets so cheap checks run first.

## 3. Distribute tasks

Start the run with distribution, so tasks spread over workers (Nx Cloud now calls agents "workers"; check the Nx Cloud docs for the current command, which moved to `nx-cloud start-workers` in 2026):

```bash
npx nx-cloud start-ci-run --distribute-on="3 linux-medium-js" --stop-agents-after="e2e-ci"
```

Pick the worker count and size from the baseline table, not by default.

## 4. Atomizer (split tests and e2e per file)

Enable the split targets in the test or e2e plugin (for example the Playwright or Cypress plugin's `ciTargetName`, which creates `e2e-ci` targets) and run those targets in CI instead of the whole suite. Each file becomes its own cached, distributable task. See [split and cache e2e tests](https://nx.dev/docs/features/ci-features/split-and-cache-e2e-tests).

## 5. Ultracache

Dynamic task packing that reuses work across runs ([announcement](https://nx.dev/blog/dynamic-task-packing-ultracache)). It needs Nx 24 or newer and is on by default for new workspaces on every plan (checked 2026-12-12); on an older workspace, upgrading Nx is the cost. It applies only in CI: local runs still hash from the declared inputs, so the local cache setup in the `working-in-nx` stack skill still matters.

## 6. Self-healing CI

Add the fix step at the end of the pipeline so it runs on failure:

```bash
npx nx fix-ci
```

Nx Cloud reads the failure and proposes a fix that someone accepts or rejects; `npx nx apply-locally <fix-id>` applies a proposed fix on the local checkout. Proposed fixes are code changes, so the team decides who reviews them. See [self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci).

## 7. Read status from a session

The [Nx MCP](https://nx.dev/docs/reference/nx-mcp) reads the pipeline status of the current branch, which `delivering` uses while following a PR. Whether it works with Bitbucket was not confirmed when the plugin spec was written.
