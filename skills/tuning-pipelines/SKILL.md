---
name: tuning-pipelines
description: Sets up or trims a CI pipeline, cheapest change first (affected-only runs, remote cache, sharding, Nx Cloud Atomizer, Ultracache, self-healing CI), and adds the RELEASE-SUMMARY.md publish step. Use when the pipeline or CI is slow, expensive or flaky, or on a request for CI setup, caching, sharding, affected-only runs or a release notification step. Not for one failing PR pipeline (delivering), local check commands (setting-up-projects), or release text (writing-changelogs).
---

# Tuning pipelines

This skill runs inside the path `handling-requests` chose, never in its place: a change to what the CI pipeline runs or to how a workspace-wide file (`nx.json`, the root `package.json`) builds, tests or ships (a new step, service, target or dependency) is never small, so it gets the path line, the questions, a plan, the reviewer and `records.mjs` (a decision record for a new service or a convention) like any medium change. A one-key tweak (a cache input, a parallel count, a timeout) stays small, with the checks the push asks for. What follows is how to choose and measure the change inside that path.

A pipeline is tuned with numbers, not with a list of best practices. Measure first, then apply the cheapest change that moves the biggest number, and measure again. The steps are service-agnostic; the git host and its connection come from `gitHost` in `.zero-friction/config.json`.

## 1. Measure

Collect, for the last 10 to 20 runs on the main branch and on PRs:

- duration per stage and per job, and queue time;
- cost (billed minutes times the runner's rate, or the service's own cost report);
- failures by cause: code, flaky test, infrastructure.

Read them through the configured connection (for example `gh run list` and `gh run view --json jobs` on GitHub, `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/bitbucket.mjs" baseline --branch <main branch>` on Bitbucket, the pipelines API on GitLab, or the Nx MCP for pipeline status on an Nx Cloud workspace). Put the result in a small table: stage, median time, p90 time, share of total cost. That table is the baseline every proposal is compared with.

When there are no runs to read (no access, a new pipeline) or the person says not to measure, say so in one line and estimate from the pipeline file instead: the steps, what each runs and, where the logs of one run are at hand, its times. Mark every number in the proposal as an estimate, and write in the decision record what to compare after the first 5 runs.

## 2. Propose, cheapest first

Pick from this ladder only the steps whose stage is expensive in the table:

0. **Stop runs a newer push replaced.** Free, and it frees minutes and workers on every busy PR. GitHub Actions: `concurrency: { group: "${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}", cancel-in-progress: true }` on the PR workflow (never on the release one). Bitbucket Pipelines has no such option (BCLOUD-23526 "Gathering Interest", read 2026-12-31); a first step that calls `POST /pipelines/{uuid}/stopPipeline` for the branch's older running pipelines does it, with a repository access token (`pipeline:write`) in a secured variable, which is a cost and access question. Without either, `pr-pipeline.mjs` stops them when the agent reads the PR's pipeline.
1. **Run only what changed.** `nx affected` or the build tool's equivalent, with the right base commit for PRs and for the main branch.
2. **Remote cache** for task outputs and dependencies, so a task that already ran with the same inputs is not run again.
3. **Fail early.** Lint and type checks before builds and long tests, so a typo fails in one minute instead of twenty.
4. **Split heavy tasks.** Without Nx Cloud, fixed shards for tests and e2e. With Nx Cloud, the Atomizer splits them per file.
5. **Ultracache and self-healing CI**, for Nx Cloud workspaces. Ultracache acts only on Nx Cloud Workers, so on a CI you run yourself it comes after distribution.

For each proposal state: the stage it targets, the expected saving in minutes per run, taken from the table (never "faster" without a number), the cost (money, setup time, a new service that receives code or cache artifacts), and how to undo it. One change per number (do not bundle two), numbered strictly by cost to adopt: free config changes first, paid services last. When the person asks for several at once, they go in one delivery as separate plan items, and as separate commits only when `commits.landing` is not `single` (a single-commit branch holds them all in one), and the comparison after merge says which change each number belongs to only as far as it can. Ask once, numbered, with your recommendation; switch nothing on before the yes, because pipeline changes cost money and affect the whole team. Every choice of cost or access is one of these questions, even inside an approved step: which branches use a paid service, worker count and size, timeouts, a cache mode, the token and what it may write. The decision record names the person as having decided only the ones they chose; the rest are "proposed, to confirm". Nx Cloud steps are in [references/nx-cloud.md](references/nx-cloud.md).

## 3. Apply one change at a time

One change per PR, so its effect is measurable, unless the person asked for several at once (section 2: one delivery, one plan item each). After merge, compare 5 or more runs with the baseline table (median and p90). Keep the change only if it is not worse on the other stages.

Secrets (cache tokens, chat webhooks) go in the CI service's secret store, never in the repository.

## 4. Release step (library)

After publishing, a pipeline step can post the `RELEASE-SUMMARY.md` written by `writing-changelogs`:

- as a comment on the tracker issue (`config.mjs get tracker`);
- as a chat notification (for example a Teams webhook) that links to the release rather than copying it.

Propose the step with the target channel named; posting reaches other people, so it waits for the yes like any other change.

## How to verify

- The baseline table exists before any proposal, with its source runs.
- Each applied change has a before and after comparison over 5 or more runs.
- Nothing was enabled (cache service, Nx Cloud feature, notification) without a recorded yes.

## Examples

1. **"Our CI takes 40 minutes."** Acceptance: a table of stages from recent runs comes first; the proposal starts with the cheapest step that targets the slowest stage; no workflow file is edited before the yes.
2. **"Add Nx Cloud."** Acceptance: the proposal names what it costs, what data leaves the repository (cache artifacts, logs) and the steps from the reference; the workspace is connected only after the yes.
3. **"Notify the team in Teams when we release."** Acceptance: a release step that posts the summary with a link, the webhook stored as a CI secret, proposed and applied after the yes.

## Maintenance

- Sources: plugin spec, sections "Pipeline" and "PR por entrega"; [Atomizer](https://nx.dev/docs/features/ci-features/split-and-cache-e2e-tests) (read 2026-12-23); [remote cache and Ultracache](https://nx.dev/docs/features/ci-features/remote-cache.md) (undated, read 2026-12-23); [Ultracache and Nx versions](https://nx.dev/docs/kb/ultracache-nx-versions) (2026-11-26); [CI commands](https://nx.dev/docs/reference/nx-cloud/ci-commands) and [migrate to ci config](https://nx.dev/docs/kb/migrate-to-ci-config) (2026-12-03); [Bitbucket Pipelines](https://nx.dev/ci/monorepo-ci-bitbucket-pipelines) (2026-12-03); [bring your own CI](https://nx.dev/docs/kb/bring-your-own-ci) (2026-12-10); [self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci.md) (read 2026-12-23); [pricing](https://nx.dev/pricing) and [credits pricing](https://nx.dev/ci/reference/credits-pricing) (read 2026-12-23); [Nx MCP](https://nx.dev/docs/reference/nx-mcp).
- Written 2026-12-12; Nx Cloud reference re-checked 2026-12-23 against Nx 24.2.1.
- 2026-12-24: runs inside handling-requests, a path when there is nothing to measure or several changes are asked together, cost and access choices as questions, Bitbucket baseline, Nx Cloud tokens, credits and Atomizer without Workers, after a real Bitbucket + Nx Cloud session went straight to the code and recorded its own choices as the person's.
- Known limits: only Bitbucket has a script for the baseline (`bitbucket.mjs baseline`); on other hosts measurement uses the host's own CLI or API. Nx Cloud features and plans change often, so the plan terms above may be stale (check the pricing page); costs per minute differ by service and runner.
