# Deliveries out of the base branch

A delivery folder (`.zero-friction/deliveries/<id>/`: the plan, one file per block, the review lines and, by default, the evidence) is working state. It should not stay on the base branch after the work lands. Briefing item 3 asks how it stays out; the answer sets two keys in the project file.

| Choice | `deliveriesInGit` | `deliveriesOnMerge` | What happens | Cost |
|---|---|---|---|---|
| Local only (recommended when one machine does the work) | `false` | (unset) | The folder is gitignored and never committed. | The work cannot go on from another machine or a cloud session. |
| Committed, out before the PR | `true` | `before-pr` (default) | The plan goes with the branch on every push; `delivering` untracks it in a last commit before opening the PR. | One more commit (amended under one commit per branch); reviewers do not see the plan in the PR. |
| Committed, stripped by the merge pipeline | `true` | `pipeline` | The plan and its evidence go in the PR, where reviewers see them; the pipeline that runs after the merge removes the folder from the base. `close-plan.mjs` leaves the committed folder alone, so no commit is added to the PR just to delete it. | A pipeline step that pushes to the base branch, with credentials allowed past its branch restrictions; between the merge and that step the folder is on the base. Only for PR mode with a pipeline on the base branch. |

Keeping the folders on the base for good is not offered: a plan left there is read as an open delivery by every checkout (session start, `status.mjs`).

## Setting up the pipeline choice

After the yes:

1. `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/strip-deliveries.mjs" --install` copies the script into `.zero-friction/bin/strip-deliveries.mjs`. The copy needs only Node, git and the clone, so the pipeline runs it without the plugin. Commit it with the setup. `--installed` exits 1 when the copy is missing or older than the plugin's; run `--install` again after a plugin update that changes it.
2. Add the step to the pipeline of the base branch, in the project's own pipeline file, and show the diff in the setup PR. The script removes only the tracked files under `.zero-friction/deliveries/` (`git rm -r`), exits 0 when there is nothing to remove, never pushes, and with `--branch <base>` does nothing on any other branch (it reads `BITBUCKET_BRANCH`, `GITHUB_REF_NAME` or `CI_COMMIT_BRANCH` when the checkout is detached). `--dry-run` lists what it would remove.

When the base branch's pipeline already makes a commit after the merge (a release script that bumps `package.json`), run the script without `--commit` before that commit: the removal is staged and lands in the same commit, one push, no second run. That holds only when the release commits everything staged: a tool that commits with a pathspec (`git commit package.json CHANGELOG.md`, as some release tools do) leaves the staged removal out, and the folder stays on the base. If you cannot tell how the release commits, use `--commit` instead, or add `git ls-files .zero-friction/deliveries` after the release step and fail the step when it prints anything. Otherwise it commits on its own:

**Bitbucket Pipelines** (pushing back works with the default HTTP origin; with branch restrictions on the base, the step needs credentials allowed to push there, such as an access token in a secured variable, [push back to your repository](https://support.atlassian.com/bitbucket-cloud/docs/push-back-to-your-repository/), undated page read 2026-12-29):

```yaml
pipelines:
  branches:
    main:
      - step:
          name: Remove delivery folders
          script:
            - node .zero-friction/bin/strip-deliveries.mjs --branch main --commit "chore: remove delivery folders [skip ci]"
            - git push origin HEAD:main
```

**GitHub Actions** ("events triggered by the `GITHUB_TOKEN` will not create a new workflow run", [trigger a workflow](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow), read 2026-12-29; the job needs `contents: write`, and a protected base branch needs a rule that lets the workflow push):

```yaml
on:
  push:
    branches: [main]
permissions:
  contents: write
jobs:
  strip-deliveries:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: |
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          node .zero-friction/bin/strip-deliveries.mjs --branch main --commit "chore: remove delivery folders [skip ci]"
          git push origin HEAD:main
```

Use the project's base branch and commit convention for the message (`writing-commit-messages`); `[skip ci]` keeps the push from starting the pipeline again on Bitbucket. A commit-msg check in the pipeline must accept that message.

3. `config.mjs set deliveriesInGit true --project` and `config.mjs set deliveriesOnMerge pipeline --project`; leave `.zero-friction/deliveries/` out of `.gitignore`.

Verify: on a test branch with a committed plan, `node .zero-friction/bin/strip-deliveries.mjs --dry-run` lists its files; after the first merge with the step, `git ls-files .zero-friction/deliveries` on the base prints nothing.
