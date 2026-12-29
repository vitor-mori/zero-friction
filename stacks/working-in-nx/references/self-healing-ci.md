# Self-Healing CI and Atomizer, from the agent's side

What an agent does with Nx Cloud's Self-Healing CI on a PR it opened, and when the Atomizer does not pay off. Setting up the pipeline (where `nx fix-ci` goes, workers, credits) is `tuning-pipelines`; this file is the part that touches local work and the branch. Facts read 2026-12-29 unless a line says otherwise.

## Contents

- [What Self-Healing does](#what-self-healing-does)
- [One commit per branch: suggestions only](#one-commit-per-branch-suggestions-only)
- [Applying a proposed fix](#applying-a-proposed-fix)
- [Format check as an Nx task](#format-check-as-an-nx-task)
- [When the Atomizer does not pay off](#when-the-atomizer-does-not-pay-off)
- [Sources](#sources)

## What Self-Healing does

`npx nx fix-ci` (an alias of `nx-cloud fix-ci`) runs at the end of the pipeline even when earlier steps failed: Bitbucket `after-script`, GitLab `after_script`, GitHub Actions `if: always()`. When every task passed it does nothing. On a failure Nx Cloud proposes a fix, verifies it when it can, and shows it in a PR comment, the Nx Cloud page and Nx Console. Someone then applies it there, applies it locally, or rejects it. It works with GitHub, GitLab, Azure DevOps and Bitbucket, through the VCS integration.

Two workspace settings ("Self-Healing CI" in the Nx Cloud workspace settings) make Nx Cloud push to the PR branch by itself:

- **Auto-apply verified code changes** commits a fix to the PR branch when the task matches the configured patterns, the agent is confident and the fix was verified. The preset "Deterministic Nx checks" auto-fixes `nx format:check`, `nx sync:check` and `nx conformance:check`. The CLI form is `nx start-ci-run --auto-apply-fixes="<globs>"`; an empty string turns it off for that run.
- **Auto-retry flaky tasks** pushes an empty commit to the PR branch.

The Nx MCP's `update_self_healing_fix` with the action `APPLY` also has Nx Cloud apply the fix in CI, which starts a new run on a new commit of the branch (as Nx's own `monitor-ci` skill describes it).

## One commit per branch: suggestions only

When the project lands one commit per branch (`commits.landing: "single"`, amended on every change), any commit Nx Cloud pushes breaks that rule, and the next `push.mjs --force` stops because someone else pushed (exit 3, `remoteChanged`). So suggest this setup, with its cost, and let the person decide:

- Self-Healing on, in suggestion mode only: "Auto-apply verified code changes" off, no "Deterministic Nx checks" preset, "Auto-retry flaky tasks" off, and `--auto-apply-fixes=""` where the pipeline calls `start-ci-run`.
- `npx nx fix-ci` in the pipeline's `after-script` (Bitbucket) or an `if: always()` step (GitHub), so a failure still gets a proposal.
- The agent applies a proposal locally and amends (below). Never `update_self_healing_fix` with `APPLY` in this mode; `REJECT` is fine when the agent writes its own fix instead.

Cost: a person or the agent has to apply each fix instead of Nx Cloud pushing it, so a green run takes one more push. Self-healing is charged per token on the plan's credits (`tuning-pipelines`, "Plans and cost"). Projects that squash on merge can leave auto-apply on: the extra commits disappear in the squash.

## Applying a proposed fix

`delivering` step 4 reads the pipeline with `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/pr-pipeline.mjs" --json`. Its `selfHealing` field names a proposal when Nx Cloud's comment on the PR carries the fix id; otherwise the Nx MCP's `ci_information` (pipeline status, failed tasks and self-healing status of the current branch) is the reader.

1. Apply it on the PR's own branch, in its checkout: `npx nx-cloud apply-locally <id>`. `nx apply-locally` is the same command (`nx apply-locally [options]`, "an alias for `nx-cloud apply-locally`"); the reference page lists no positional argument, while Nx's own `monitor-ci` skill runs it with the fix's short link. The comment or Nx Cloud's "Apply Locally" button gives the exact line; check it with `--help` on the installed version before the first use.
2. Read the diff as you would your own (`git diff`): a fix that touches files outside the failure, weakens a test or turns a rule off is not kept.
3. Run the failed task locally through Nx (`npx nx run <project>:<target>`), then the checks of `delivering` step 1.
4. Commit with `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit.mjs" --file <message>`, which amends under `single`, and push with `push.mjs --force`.

Each applied proposal counts as one of `delivering`'s fix rounds.

## Format check as an Nx task

Self-Healing fixes failed tasks. A format check that runs as a bare command in the pipeline is not a task: Nx Cloud sees no failed task to fix, and the check is never cached. Suggest a root target instead, for example in the root `package.json`:

```json
"nx": { "targets": { "format-check": { "command": "nx format:check", "cache": true, "inputs": ["default"] } } }
```

and run it with the other targets (`npx nx affected -t format-check lint test build`, or as a `dependsOn` of the project's `verify` target). Cost: one target, and its inputs must cover the formatter's config (`.prettierrc`, `.oxfmtrc.json`) so a config change reruns it. Prove it like any cached target: the second run comes from cache.

## When the Atomizer does not pay off

The Atomizer splits a test or e2e target into one task per file (`<ciTargetName>--<file>`, see `tuning-pipelines` step 4), so each file is cached and spread over workers on its own. It costs more than it saves when:

- **A coverage threshold is per project.** A threshold is enforced on the whole project's run (Vitest's or Jest's coverage settings); a file run alone covers a small part and fails or skips the threshold, and the per-file reports still have to be merged. Keep that project's test target whole, or run the threshold check as a separate task after the atomized run that merges the reports.
- **The files are many and small.** When each file runs in less time than the runner takes to start (transform, environment, a browser), setup dominates and a hundred one-second tasks cost more than a few shards. Shard as Nx tasks instead: a few targets that each run a slice (`vitest --shard=1/4` to `4/4`, Playwright `--shard`), each cached and distributed like any task, not one task per file.
- **No Workers.** Without Nx Cloud Workers the per-file tasks run on the same machine; they are still cached one by one, but the run does not get shorter (and Nx 24.2.1 needs `NX_SKIP_ATOMIZER_VALIDATION=true` there, `tuning-pipelines` step 4).

Measure before and after with the pipeline's own step times (`bitbucket.mjs baseline`, or the CI's run times), as `tuning-pipelines` asks.

## Sources

- [Self-Healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci.md): the `fix-ci` placement per CI, auto-apply conditions, the "Deterministic Nx checks" preset, `--auto-apply-fixes`, auto-retry pushing an empty commit, the ways to apply (read 2026-12-29).
- [Nx commands](https://nx.dev/docs/reference/nx-commands.md): `nx fix-ci [options]` and `nx apply-locally [options]`, aliases of the `nx-cloud` commands (stored copy dated 2026-12-15, read 2026-12-29).
- [Nx MCP](https://nx.dev/docs/reference/nx-mcp): `ci_information`, `ci_task_output`, `update_self_healing_fix` (undated, read 2026-12-29).
- Nx's `monitor-ci` skill ([listing](https://smithery.ai/skills/nrwl/monitor-ci), undated, read 2026-12-29): `nx-cloud apply-locally <shortLink>`, `update_self_healing_fix` actions `APPLY`, `REJECT`, `RERUN_ENVIRONMENT_STATE`.
- [What's new in Self-Healing CI](https://nx.dev/blog/whats-new-in-nx-self-healing-ci) (2025-10-14): `--auto-apply-fixes` patterns, fixes applied only after verification.
- Not confirmed: the exact text of Nx Cloud's PR comment on Bitbucket (whether it carries the `apply-locally` line); the Atomizer coverage behavior was reasoned from how thresholds work, not measured.
