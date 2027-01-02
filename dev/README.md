# Working on the plugin

Everything here is for changing zero-friction itself; installed projects never read it.

- `SPEC.md`: the design, in Portuguese.
- `PRINCIPLES.md`: the mantra and principles every change to the plugin is held against, with the checklist each change answers (Portuguese).
- `tests/`: `npm test` runs the node test suite for scripts, hooks and the workflow; CI (`.github/workflows/ci.yml`) runs it on every pull request and on main, on Node 20 and 22, with the skill lint and the validation. Before a commit, run the tests tied to the changed files (`node --test dev/tests/<file>.test.mjs`), `node scripts/friction/lint-skill.mjs skills agents stacks` and `npm run validate` (`claude plugin validate . --strict`, which fails on warnings too).
- `release.mjs`: `node dev/release.mjs <version> "<change>" [--why "<reason>"] [--title "<commit subject>"]` writes the version in every manifest that carries it (`.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `package.json`, and any other JSON at the root or in its dot folders with the plugin's version) and adds the row to the history table at the end of `SPEC.md`; it prints the files changed and the commit title. `--check` only says whether the manifests agree and the history has the version. No git.
- `telemetry-relay/`: the failure report relay (Cloudflare Worker); `node dev/telemetry-relay/deploy.mjs` after each release, from the machine that holds its `wrangler.toml` ([telemetry-relay/README.md](telemetry-relay/README.md)).
- `tests/mods-engine.test.tsx`: the mods in Claude Code's own test host, `npm run test:mods` (`claude plugin test .`); `npm test` does not run it. To see them drawn, `claude --plugin-dir <clone>` in a terminal.
- `evals/`: EDD (eval-driven development) cases, fixtures, the local runner (`run-local.mjs`), `RESULTS.md`, and three helpers: `ran.mjs` (given to shell graders as `$EDD_RAN`: did the run call a tool matching a pattern, and in what order), `skill-check.mjs` (`$EDD_SKILL`: the shape of a skill setup wrote for a stack with no pack: paths, caveats with checks, dated sources, eval cases, mapped in `stackSkills`) and `workdir.mjs` (where the work folder below is). [evals/README.md](evals/README.md) explains the cases and the grader types.
- `agents/`: `real-run.mjs` installs the plugin in the real Codex and Gemini CLI (isolated homes in the work folder) and runs each against a local model server (`mocks.mjs`) that scripts a frozen-file edit, a lint failure and a failing exit check; it checks that each hook's answer reached the model. No account or network needed; a CLI not on PATH is skipped.

## The repo and the work folder

The repo holds only the plugin and these dev files. What a session produces while working on the plugin (EDD rounds, their logs, snapshots of older versions, patches) goes to one work folder, never into the repo and never next to the clone:

```text
<work>/                       ZF_WORK_DIR, or <system temp>/zero-friction
  runs/<date-time[-label]>/   one EDD round: <case>/<run>/, results.json, run.log
  runs/LATEST                 the newest round; grade, report and judge use it by default
  snapshots/<name>/           the plugin at an older ref (git worktree), for prepare --plugin
  patches/                    patches kept between sessions
```

On Windows the default is `%TEMP%\zero-friction`. Set `ZF_WORK_DIR` to keep it somewhere stable, for example `C:\Dev\zf-work`, but not as a sibling of the clone and not inside it: Claude Code reads `CLAUDE.md` and `.claude/` up the folder tree, so a case run inside the repo would see the repo's own settings.

```bash
node dev/evals/run-local.mjs prepare small-request,delivering --runs 1 --label regress   # new round
node dev/evals/run-local.mjs prepare small-request --runs 1 --baseline --round latest   # same round, no plugin
node dev/evals/run-local.mjs cli small-request --runs 1 --budget 5                      # claude -p per case, trace kept (signed-in CLI)
node dev/evals/run-local.mjs judge small-request                                        # llm graders again, 3 votes each (--judge-model)
node dev/evals/run-local.mjs grade small-request,delivering                             # newest round
node dev/evals/run-local.mjs report                                                     # table for RESULTS.md
node dev/evals/run-local.mjs where                                                      # work folder, rounds, snapshots
node dev/evals/run-local.mjs snapshot v0.5.0 --name v050                                # then prepare ... --plugin <printed dir>
node dev/evals/run-local.mjs clean --keep 5 [--snapshots]
```

Every command also appends its output to the round's `run.log`, so there is no reason to redirect output into a `.log` file. `--out <dir>` still works and warns when the folder sits next to the repo or inside it.
