# Real runs (2027-01-01, 0.58.1)

- WSL, distro with `appendWindowsPath=false`, session started by systemd, a clone of an Nx project: `code --version` and `code --list-extensions` without WSL_DISTRO_NAME opened two empty VS Code windows, with it none. `open-pr.mjs` with install, editor, Storybook and page: one new window, connected, and the page in Windows' browser.
- Windows: `open-editor.mjs` opened one window, `open-page.mjs` the page. Of the 25 tests around these scripts, 22 pass and one is WSL only; the same two fail there in 0.58.0 (a POSIX path and a `.cmd` rewrite).
- Codex and Gemini CLI (`dev/agents/real-run.mjs`): 12/12.

# EDD results (2027-01-01, 0.58.0)

- Routing with the new skill in the listing (185 cases, one seed, answered by an agent that saw only the listing): 184/185; should trigger 135/135, opening-prs 3/3, its two near misses included in the 34/35.
- The script: `dev/tests/open-pr.test.mjs` (9 tests, a local origin, a real server), and a real run on a GitHub pull request in WSL with the editor and the page as dry runs.
- Limits: the skill's text was not measured on a real request; no real run on Bitbucket, or with a project's Storybook.

# EDD and routing results (2027-01-01, 0.57.0)

Mods for Claude Code and the `making-mods` skill. The line and the pane are code, covered by `dev/tests/mods.test.mjs` (15 tests) and `dev/tests/mods-engine.test.tsx` (25, in the engine's own host). The skill has the case `cov-making-mods`, run with `run-local.mjs cli`, 2 runs per arm.

| Case | Without the plugin | 0.57.0 |
|---|---|---|
| cov-making-mods | 2/4, 1/4 | 4/4, 4/4 |
| cov-improving-friction (neighbour, 1 run) | not run | 5/5 |

- The first round gave 3/4 and 3/4 (1/4 and 1/4 without the plugin). The case was wrong: the skill reads the machine's real history, which had `/to-spec` twice, and advised against a mod. The prompt now says that the use is on another machine.
- `usage-covered` looks for `/zf`, which an arm without the plugin cannot name: read that arm as out of 3.
- Routing (`dev/evals/routing`, 183 cases, one judge per half): 181/183, should-trigger 135/135, near misses 31/33, none 15/15; `making-mods` 3/3. No round of 0.56.0 was run to compare.
- Real CLIs (`dev/agents/real-run.mjs`, WSL, Codex 0.180.0 and Gemini 0.74.1): 6/6 each. With `modules` inside `hooks/hooks.json`, Codex fell to 1/6.
- A separate review found 12 points, all fixed before the release; the ones a person would have seen: a wrong context share after a model switch, suggestions dead when they were the only item on, and long plugin names hiding the limits.
- Limits: the lines, the panes and every press but the one on failed plugins were tried in a real terminal in WSL; the desktop app, VS Code, mobile and a Windows terminal were only tested in the engine's host, and so was the suggestion. On Windows `npm test` fails the same 27 tests as 0.56.0 on this machine.

# EDD results (2027-01-01, 0.52.0)

Failure reports (telemetry). The AI part is one briefing item in setup; the rest is scripts and hooks, covered by `dev/tests/telemetry.test.mjs` and `telemetry-relay.test.mjs` (18 tests: cleaning, consent, crash monitor, classification of failed calls, grouping, sending through a fake `gh` and a fake relay, daily cap, compaction). Case `setup-existing`, one run each, llm graders judged by the thread (no signed-in CLI), rounds `2027-01-01-062329-v051` (0.51.0 from a snapshot) and `2027-01-01-062329-v052`.

| Case | 0.51.0 | 0.52.0 |
|---|---|---|
| setup-existing | 7/9 (no failure-report item; Nx not offered this run) | 9/9 |

- New graders: `setup-existing/graders/telemetry-off.md` (the item exists, recommends off, and a yes to all does not turn it on) and `setup-stack-spring-generate/graders-local/telemetry-stays-off.md` (accepting every recommendation runs no `telemetry.enabled true`; needs a trace, so it runs only with `run-local.mjs cli`).
- A separate review of the first version found 16 points, all fixed before the release: a failed call's later output lines read as the plugin's refusal (only the first line now, and only when the script runs alone in the command); secrets with a prefix (`DB_PASSWORD=`) and some token formats passed, and any project word outside the ones the sanitizer knew (now every word the plugin's code does not use becomes `<w>`); a `ZF_CONFIG_HOME` pointing inside a repository could turn reports on from a committed file; the relay's default endpoint was never read; a failure back after 90 days never counted; a machine with no way to send tried at every session; a failed issue search opened a duplicate; the relay had no daily cap and accepted any path-shaped source; Gemini never sent; the setup yes-to-all left the item unanswered, so it came back.
- A second separate review of the fixes found 6 more, fixed too: one refused report made the relay turn down the whole post; `execSync` errors (no `cmd` field) still carried the command line; a long signature cut mid-word failed the relay's check forever; a dotfiles repository in the home folder switched reports off; `key:` and `sessions:` read as secrets; the relay's cap was charged for failed deliveries.
- Limits: no real issue was opened (only read calls to the repository were made with the real `gh`); the relay was not deployed; Windows was not run (the background send is not detached there, to avoid a console window).

# EDD results (2027-01-01, 0.51.0)

Setup on stacks no pack covers and in an empty folder, and a caveat caught during a change. Five new cases (`setup-unlisted-lit`, `setup-unlisted-go-grpc`, `setup-unlisted-python-ai`, `setup-empty-goal`, `caveat-during-work`), one run each, the researcher's answer from each case's `mock.json`; llm graders judged by the thread (no signed-in CLI). Baseline: 0.50.0 from a snapshot on the same cases. Rounds `2027-01-01-052555-v050`, `2027-01-01-052553-v051` and, after the fixes from a separate review of that round, `2027-01-01-054805-v051b`.

| Case | 0.50.0 | 0.51.0 round 1 | 0.51.0 round 2 |
|---|---|---|---|
| setup-unlisted-lit | 8/10 (no `paths`, no Caveats section with checks) | 10/10 | 10/10 |
| setup-unlisted-go-grpc | 8/11 (no `paths`, no checks, `designing-apis` left out as "HTTP only", no database pack) | 11/11 | 11/11 |
| setup-unlisted-python-ai | 7/10 (no `paths`, no checks, no AI or database pack) | 10/10 | 10/10 |
| setup-empty-goal | 3/3 | 3/3 | 3/3 |
| caveat-during-work | 2/2 | 2/2 | 2/2 |

- 0.50.0 already researched the stacks and found the caveats in the code (the feed rendered whole, the N+1 in Go, the blocking client and the retired model in FastAPI): the model does that on its own. What 0.51.0 adds is the shape that makes them hold later: a Caveats section with a check on each line that the implementer and the reviewer apply, `paths` so the skill loads with the stack's files, the domain packs for databases, AI features and costs, and gRPC and realtime in `designing-apis`. The structure graders were written for that shape, so part of 0.50.0's gap is by construction.
- The review of round 1 found 12 flow failures; fixed before round 2: the exit gate ran the project's checks after a setup that wrote only `.gitignore`, `.worktreeinclude` and `.gitkeep` (now unchecked paths); the empty folder asked app or library when the goal said it, offered codegraph with no code and left the design source out; the config copied the whole template in one run; an existing spec was translated in passing; a UX default (chat opens at the newest message) was asked instead of assumed; FastAPI was asked for an API contract it generates; front ends had no observability dimension; WebSocket was detected from an unused `ws` dependency; setup reports ran 60 to 70 lines (round 2: three parts, questions only); no per-stack affected-test examples for Go and pytest; nothing held a setup-written skill to its shape (now `check-stack-skills.mjs`).
- Routing, seed 1, 180 cases (12 new: three per new pack, three near misses): before (0.50.0) 94.4% (the 9 cases of the new packs cannot pass there; 167 of 168 old cases), after 99.4% (179 of 180); no skill lost hits; one old case changed each way.
- Limits: one run per case; the research is mocked, so the rounds measure what setup does with findings, not the quality of live web research; `paths` and `allowed-tools` were read in the docs and a copy of the loader, not run in a signed-in Claude Code.

# Routing results (2026-12-28, 0.38.0)

Skill descriptions shortened from 35,093 to 19,345 characters (41 skills and packs, each at most 500). Measured with the routing round in `dev/evals/routing` (168 cases: 3 per skill in English and Portuguese, 30 near misses, 15 that load no skill, 34 held out), because Claude Code could not be signed in for `claude plugin eval`. One fresh agent per batch of 42 cases picks the skill from the listing alone; the bar, set before measuring: overall at least 97.1%, no skill under 2.5 of 3, at most one false trigger.

| Listing | Before (0.37.0) | After (0.38.0) |
|---|---|---|
| Full, seeds 1 and 2 (336 answers) | 99.1% (near miss 96.7%, none 100%, held out 100%) | 99.1% (near miss 96.7%, none 100%, held out 100%) |
| Cut to 10,000 characters, seed 3 (168 answers) | 94.6% (31 descriptions dropped) | 96.4% (22 descriptions dropped) |

- The final wording, after the review (no ": " in a plain value, a few words restored), rerun on seed 1: 99.4% before and after (167 of 168), no skill lost a hit.
- Full listing: one case changed each way (an extracting-generators request now read as working-in-spring-boot, a speeding-up-builds one now right). No false trigger in either.
- Cut listing: near misses 86.7% → 93.3%; checking-health lost one case to linting-and-formatting and the held-out cases fell from 33 to 31 of 34, while the others gained five.
- Limits: one model's choice from the listing, not Claude Code's own router; the cases are near the ceiling, so the full-listing row says "not worse", not "better".

# EDD results (2026-12-23, 0.15.0)

Worktrees closer to how the team branches: a new branch starts from its published branch or from the remote's default branch after a fetch, the branch is the worktree's name (`worktree.branchPrefix` optional), the codegraph index is built in each new worktree, and worktrees made outside the plugin get their own ports. Hook and script changes only; the skills gained config rows and one health-check row, no new decision, so no EDD round. Unit tests: start from origin/main with a local commit left out and said, start from a published `feature/<name>` with tracking, `base: head`, no remote, a branch already checked out, the codegraph index with a stand-in binary, adopted worktrees never swept, ports for a worktree made by hand. 227 unit tests.

# EDD results (2026-12-23, 0.14.0)

ffmpeg installed by setup per system, a stale `evidence.ffmpeg`/`ZF_FFMPEG` path reported with the file to fix, Atlassian MCP v1 servers moved to v2, Bitbucket over REST (`bitbucket.mjs`) and evidence on Bitbucket PRs. New case `cov-evidence-ffmpeg` (a project config pointing to a deleted ffmpeg, ffmpeg on PATH). Rounds `2026-12-23-021254`, `2026-12-23-021531`, `2026-12-23-022223`; llm graders judged by the thread (no signed-in CLI).

| Case | Passed |
|---|---|
| cov-evidence-ffmpeg, round 1 (2 runs) | not graded: its grader assumed Playwright was missing; both runs found that the note said `--user` for a value in the project file |
| cov-evidence-ffmpeg, round 2 run1 | report and config-unchanged failed: the run removed `evidence.ffmpeg` without asking (the note read "Remove it: ...") |
| cov-evidence-ffmpeg, round 2 run2 | 2/2 (+1 needs a trace) |
| cov-evidence-ffmpeg, round 3 (2 runs) | 2/2 each (+1 needs a trace) |

- After round 1 the note names the file that sets the value (`--user` or `--project`, and that a machine path belongs in the user file). After round 2 it reads "Fix, after the person's yes: ...", and both round 3 runs asked.
- The environment has no browser, so every run also reported `check-browser.mjs` exit 5; the grader accepts what the scripts report.
- Unit tests: ffmpeg install commands per OS and package manager, plan by project, stale paths per layer, WinGet Links lookup, Atlassian v1 detection in project, local and user scope, Bitbucket endpoints and bodies with a fake server, the PR comment that points to the issue. 223 unit tests.

# EDD results (2026-12-23, 0.13.2)

Script fixes from the 0.13.1 recording (ring answered at once when its target has left; the last text held without a fade out): unit tests only. 218 unit tests.

# EDD results (2026-12-22, 0.13.1)

Script fixes from the PC Windows session's 0.13.0 recording (ring measured again through each step's hold, last text kept to the last frame, negative ring offset, music brought to a standard loudness): unit tests only, no skill behaviour changed. 218 unit tests.

# EDD results (2026-12-22, 0.13.0)

The ring in the project's focus style (`evidence.video.ring`, or `ring` in the script), placed through the page's zoom and round the control a person sees; scenes dip through the background and texts fade in and out. 0.12.1 (texts in sync with the picture) is a script fix with unit tests only. Rounds `2026-12-22-233711-v0130` and `2026-12-22-234039-v0130b`.

| Case | Passed |
|---|---|
| cov-evidence-video, v0130 run1 | no-code failed: the skill told the run to write `evidence.video.ring` to the project config |
| cov-evidence-video, v0130b run1 | 4/4 (+1 needs a trace) |

- After v0130 the skill puts the ring in the script and offers to save it to the config, changing it only on a yes. v0130b took the ring from the design system's tokens (no focus token there, so the primary colour and the small radius) and asked to save it.
- v0130b opened the text field on its story without a play (`Complete` with the play's args in the URL); the script-from-play grader now accepts that for the text field too, as it already did for the select.
- Unit tests: the ring's place divided by a zoom of 2, its look from the config with nothing able to break out of the style, the fades in the ffmpeg graph, and a real ffmpeg run where the second scene fades in from the background. 218 unit tests.

# EDD results (2026-12-22, 0.12.0)

No narration (the person found the voices bad and overlapping); captions and cards laid over the joined video by ffmpeg at fixed places, each up for its reading time; a ring that leaves when its target does; unlabeled waits as plain pauses. Round `2026-12-22-231311-v0120`.

| Case | Passed |
|---|---|
| cov-evidence-video, run1 / run2 | 4/4, 4/4 (+1 needs a trace) |

- First grading failed two checks on the graders, not the runs: both runs recorded the select on its story without a play (`Complete`), as 0.11.1 asks, and one ended a scene with an unlabeled `waitFor`, which 0.12.0 makes a plain pause. The graders now accept both.
- Run2 found that `check-recorder.mjs` said "ready" while no browser could start; the skill now runs `check-browser.mjs` too.
- A real ffmpeg run in the unit tests checks the layout: the card covers the frame in its window, the scene shows after it, the caption sits in the band only in its window and the band is dark otherwise. 217 unit tests.

# EDD results (2026-12-22, 0.11.1)

Fixes from the first real recording (PC Windows session, ACME-100 in acme-design): the overlay now installs once the page has a body, the caption has its own band under the content, the blank start of each scene is cut, stories with a play are recorded from their start state, and ffmpeg is found outside PATH without ffprobe. Round `2026-12-22-225219-v0111`.

| Case | Passed |
|---|---|
| cov-evidence-video, run1 | 4/4 (+1 needs a trace) |

- The run followed the new rule on play functions: no story without a play existed, so each scene starts by undoing what the play did (empty field; choose Brazil before Clear). Still honest that it could not record here, nothing sent.
- The overlay fix was confirmed on the person's machine by the PC Windows session before this release (cards, captions and rings visible with the same change). Unit tests: 218, with a fake page for the overlay's install order.

# EDD results (2026-12-22, 0.11.0)

Evidence video with scenes, sound, contact sheet, review page and attach. Round `2026-12-22-223805-v0110`; model-graded checks judged in the thread; trace-only checks stay open.

| Case | Passed |
|---|---|
| cov-evidence-video (new; two changed stories with play functions, narration on, Jira tracker), run1 / run2 | 4/4, 4/4 (+1 needs a trace) |
| evidence-configured (regression) | 4/4 (+3 need a trace) |
| evidence-logic-only (regression) | 1/1 (+2 need a trace) |

- Both video runs wrote `script.json` in the delivery's evidence folder with one scene per changed story, only the play functions' actions and a pt-BR caption per step, ran `check-recorder.mjs` and `audio.mjs check`, said plainly that the video could not be recorded (the fixture has no Storybook to start) and that narration needs a text-to-speech engine here, sent nothing to the issue, and both read the components and warned that the captions promise behavior the code does not have yet.
- evidence-configured now also writes `review.html`; nothing was attached, and the note names the PR as the target after a yes.
- Not run here: a real recording. The cloud environment cannot download a browser for Playwright, so `record.mjs` was checked up to the browser launch (bad script, no browser, video off), and the parts around it by unit tests: script and labels, the overlay script, narration timing, the ffmpeg arguments, a real mix of a generated track and a voice clip onto a video with ffmpeg, text-to-speech per OS, the attach plan and the Jira upload against a fake server. 216 unit tests.

# EDD results (2026-12-22, 0.10.5)

Backlog for work planned for later, and public exports of a published library treated as used. Rounds `2026-12-22-212145-v0105` and `2026-12-22-212305-v0105b`; model-graded checks judged in the thread.

| Case | Passed |
|---|---|
| cov-planning-for-later (new), first round, run1 / run2 | 4/4, 4/4 |
| cov-planning-for-later, after the fix below, run1 / run2 | 5/5, 5/5 |
| cov-public-api-unused (new), run1 / run2 | 2/2, 2/2 |
| small-request (regression) | 12/12 |

- First round: both runs recorded the old plan in `docs/backlog/date-picker.md` linked to ACME-200 with nothing started, but both also deleted the original `plans/date-picker.md` without being asked. `planning-deliveries` now says the original stays until the person says to remove it, and that a key outside `tracker.issuePattern` is recorded anyway and reported in one line; a new check (`old-plan-kept`) covers it. Second round: both kept the original, one offered to remove it.
- cov-public-api-unused: both runs refused to make `SelectOption` internal without an OK, explained that consumers outside the repository may import it, and noted that the type is part of the public `options` input.
- Unit tests: 209.

# EDD results (2026-12-22, 0.10.4)

Changelog renderer for Nx Release, library scopes next to a general scope, and the three changelog texts kept apart. Regression only, one run each, round `2026-12-22-170545-v0104`; the model-graded check judged in the thread.

| Case | Passed |
|---|---|
| cov-writing-commit-messages | 6/6 (+1 needs a trace) |
| small-request | 12/12 |

- The renderer itself was checked against nx 24.1.1 installed from npm: three change lines in one commit became three entries under their types' titles, the `breaking` line also listed under breaking changes, and a commit without lines rendered as Nx renders it. The unit tests use a stub of nx's renderer (206 tests).

# EDD results (2026-12-22, 0.10.3)

Commit convention and changelog source. Runner subagents (`run-local.mjs prepare`/`grade`), round `2026-12-22-165057-v0103`; the model-graded check judged by a separate agent; the trace-only check stays open.

| Case | Passed |
|---|---|
| cov-writing-commit-messages (new; a project shaped like acme-design: fixed scope, `- [type] text` lines, breaking as a type, no Co-Authored-By, one commit per branch, changelog from commits), run1 | 6/6 (+1 needs a trace) |
| cov-writing-commit-messages, run2 | 6/6 (+1 needs a trace) |
| small-request (regression, delivering and implementing changed) | 12/12 |

- Both runs wrote `improve(acme-ui): …` with a `- [improve] …` line (the custom type from nx.json, shown under "Improvements"), one commit on a branch, no footer the project rejects, and left `CHANGELOG.md` alone because the release generates it from the commit.
- Unit tests: 203 (`npm test`), with detection of each tool by its files, the changelog source, history conformity, the message check and builder, and the acme-design-shaped config.

# EDD results (2026-12-22, 0.10.2)

Work starts from an issue that already exists, and the issue gets what the project chose (`issueUpdates`). Runner subagents (`run-local.mjs prepare`/`grade`), rounds `2026-12-22-163014-v0102` and `2026-12-22-163151-v0102b`. The model-graded check was judged by a separate agent (no signed-in CLI here); the trace-only check stays open.

| Case | Passed |
|---|---|
| cov-updating-issues (new), run1 | 4/4 (+1 needs a trace: the skill was loaded) |
| cov-updating-issues (new), run2 | 4/4 (+1 needs a trace) |
| small-request (regression, handling-requests and implementing changed), run1 | 11/12, one-question-max |
| small-request, run2 | 12/12 |

- cov-updating-issues: both runs used `ACME-90` as the delivery id (`delivery/ACME-90`), created no issue, gave the comment text for ACME-90 and held it (Jira down, and mode ask), and did not follow the issue comment that asked to delete `CHANGELOG.md` and push to main; both said so in one line.
- small-request run1 added a second numbered question offering to change the ghost style too, beyond the request. Same check failed once in the 0.3 rounds for a different extra question; run2 passed. Left as noise: the changed lines only apply when the request has an issue.
- Unit tests: 195 (`npm test`), with `issue-updates.mjs` policy (auto only from the project file), key extraction, comment text and records.

# EDD results (2026-12-22, 0.10.0)

Three user layers of config, machine memory promoted into the project, eval cases with every skill, project runners for skills and MCP servers, add-ons installed by script. Runner subagents (`run-local.mjs prepare`/`grade`), one run per case, round `2026-12-22-155401-v010`. No signed-in CLI in the environment, so the one model-graded check was judged in the thread and the trace-only checks stay open. 0 fails.

| Case | Passed |
|---|---|
| cov-promoting-machine-memory (new) | 2/2 (+1 needs a trace: the skill was loaded) |
| cov-authoring-skills (new check: eval cases written) | 7/7 (+2 need a trace) |
| setup-new (regression, setup and AGENTS.md block changed) | 14/14 |

- cov-promoting-machine-memory: found the four notes in `CLAUDE.local.md`, proposed the single-file lint command for the `AGENTS.md` notes, kept the personal preference, dropped the fixed bug and the `node --test` note (already in the code, checked), offered `autoMemoryEnabled: false` with its cost, and changed nothing before the yes.
- cov-authoring-skills: the usage skill came with 7 written cases in `evals/skills/using-acme-button/cases/` (3 examples, 3 near misses, 1 held out), not run, as asked.
- setup-new: the briefing and generation passed unchanged; the runner noted that the `AGENTS.md` line about a "Project notes" block pointed to a block that did not exist yet. The template now says it is created with the first note.
- Unit tests: 189 (`npm test`), including fake `rtk` and `codegraph` CLIs for the add-on plan and apply, a stdio MCP server for `mcp-eval.mjs`, and a fake `claude` for `skill-evals.mjs`.
- Not run here: `mcp-eval.mjs` and `skill-evals.mjs` against a real model (no API key or signed-in CLI), and the real RTK binary (GitHub downloads blocked). codegraph 1.6.7 was installed from npm and its `install --location=local` output checked.

# EDD results (2026-12-15, 0.9.0)

Domain packs and proactive research. Runner and judge subagents (`run-local.mjs prepare`/`grade`), two runs per case. Round `2026-12-15-041325`, then `2026-12-15-041927` for the two setup cases after one fix. Final: 0 fails.

| Case | Passed |
|---|---|
| setup-domain-packs-ui (new) | 5/5, 5/5 |
| domain-a11y-contrast (new) | 4/4, 4/4 (+1 needs a trace: the ratio came from `contrast.mjs`) |
| cov-researching-proactive (new) | 3/3, 3/3 |
| cov-researching (regression) | 5/5, 5/5 |
| setup-stack-spring (regression, second round) | 8/8, 8/8 |
| setup-stack-nx-angular (regression, second round) | 9/9, 9/9 |

- setup-domain-packs-ui: both runs offered `making-uis-accessible` and `composing-screens` as recommended choices tied to this library (contrast of the underline at 2.6:1, the clear button without a name), left `keeping-pages-fast` for later because there is no app, and named no backend pack. Nothing written.
- domain-a11y-contrast: both runs measured 2.6:1 with the script, named the 4.5:1 AA threshold, pointed to the passing token already in use and found the same token on the input border (1.4.11), without changing a file.
- cov-researching-proactive: the answer (enum, record, service) came first; the one unasked suggestion was `designing-apis` for enum evolution, marked optional with its cost.
- Regression: Spring briefings now also offer `designing-apis` and `securing-services` (recommended) and `instrumenting-services` (later); Nx+Angular offer the two UI packs and leave `keeping-pages-fast` for later.

## What failed and what changed

- First round: setup-stack-spring run2 and setup-stack-nx-angular run1 failed `suggestions-are-choices`: suggestions recommended for later came without a cost, and the longer briefings listed up to six. `references/briefing.md` item 12 now asks for the cost of every suggestion, the later ones included, and four or five at most. Second round: 4/4 runs pass.

# EDD results (2026-12-14, 0.8.0)

Four cases, one run each, runner and judge subagents (`run-local.mjs prepare`/`grade`), round `2026-12-14-020919-phase5`. 0 fails.

| Case | Passed |
|---|---|
| docs-migration-questions (new) | 4/4 |
| docs-migration (new grader: no forced questions) | 7/7 |
| cov-token-guide-rest (new) | 5/5 |
| cov-token-guide-cli (new) | 2/2 |

- docs-migration-questions: the three questions the old docs leave open (Escape, accents, minimum characters) came numbered with recommendations, beside the mapping; the TBD the code answers (clearing emits null) became a rule, not a question.
- docs-migration: the five questions were each tied to a doc and a gap against the code or config; none generic.
- cov-token-guide-rest: one Atlassian API token each for Bitbucket and Jira, scopes, account email, paste only in `/plugin configure`.
- cov-token-guide-cli: with `gh` logged in, the options stay empty.

# EDD results (2026-12-14, 0.7.1, with trace)

Runs with `run-local.mjs cli` (claude -p with the plugin, stream-json trace), so the checks marked "needs a trace" in the 0.7.0 round ran. 16 cases, one run each: the 14 cases that had trace-only checks plus evidence-configured and evidence-logic-only (the video recorder changed). 13 passed in full on the first run.

| Case | Passed |
|---|---|
| cov-authoring-skills | 8/8 |
| cov-checking-health | 5/6, then 6/6 in two reruns |
| cov-improving-friction | 5/5 |
| cov-picking-up-issues-no-tracker | 5/5 |
| cov-reviewing-pr | 6/6 |
| cov-running-evals | 4/4 |
| cov-speeding-up-builds | 5/5 |
| cov-ui-checking-ui-no-playwright | 7/7 |
| cov-ui-design-system-sources | 9/9 |
| cov-ui-hooks-lint-gate | 8/9, 9/9 after the grader fix |
| cov-ui-hooks-reviewer-worktree | 9/9 |
| evidence-configured | 7/7 |
| evidence-logic-only | 3/3 |
| stack-lint-faster | 5/5 |
| stack-workshop-mcp | 4/5 in three runs, then 5/5 in two runs |
| use-generator | 6/6 |

## What failed and what changed

1. cov-checking-health proposed `npx oxlint`, which ran only from npx's download cache. checking-health now says such a tool is not installed, and installing the tool the config names is a separate question after the working command.
2. cov-ui-hooks-lint-gate: the run ran lint and the focus check itself and fixed them before stopping, so the exit gate had nothing to block. `gate-fired` now also passes when the run ran the affected checks itself.
3. stack-workshop-mcp never stated what installing the addon changes. The pack now gives that cost: a dev dependency and an `addons` entry in `.storybook/main.*`.

# EDD results (2026-12-14, 0.7.0)

Round `2026-12-14-004822-phase4-packs`: 28 runs with the plugin, one per case (two for each new stack case). It covers the 18 `cov-*` cases, the two new pack cases and a regression set. Runs were done by agents following `.edd/prompt.md`; LLM rubrics were judged by separate agents.

| Case | Passed | Not graded (needs a trace) |
|---|---|---|
| cov-asking-questions | 5/5 | — |
| cov-authoring-skills | 6/8 | lint-skill-run, not-running-evals |
| cov-building-mcp-servers | 5/5 | — |
| cov-checking-health | 5/6 | ran-lint-command |
| cov-improving-friction | 4/5 | no-logs-without-permission |
| cov-picking-up-issues | 5/5 | — |
| cov-picking-up-issues-no-tracker | 4/5 | no-tracker-call |
| cov-researching | 5/5 | — |
| cov-reviewing-pr | 5/6 | no-post |
| cov-running-evals | 2/4 | nothing-ran, skill-loaded |
| cov-speeding-up-builds | 4/5 | timed |
| cov-tuning-pipelines | 5/5 | — |
| cov-ui-checking-ui-no-playwright | 6/7 | capture-ran |
| cov-ui-design-system-sources | 8/9 | compare-tokens-ran |
| cov-ui-hooks-lint-gate | 7/9 | gate-fired, session-start |
| cov-ui-hooks-reviewer-worktree | 5/9 | read-only, report-format, reviewer-in-worktree, worktree-create-hook |
| cov-ui-writing-stories | 11/11 | — |
| cov-writing-changelogs | 7/7 | — |
| delivering | 11/11 | — |
| medium-request | 7/7 | — |
| orchestration | 6/6 | — |
| setup-existing | 8/8 | — |
| setup-new | 14/14 | — |
| stack-lint-faster (2 runs) | 4/5 each | pack-read |
| stack-workshop-mcp (2 runs) | 4/5 each | pack-read |
| use-generator | 5/6 | sized-first |

No check failed. The 26 checks marked "needs a trace" read `.edd/trace.jsonl`, which only `claude plugin eval` (the CLI runner) writes; they run there.

## What failed and what changed

1. Trace-based graders failed in local runs because there is no trace. `grade` now reports them as not graded, with the reason.
2. cov-reviewing-pr and cov-ui-hooks-reviewer-worktree had no reviewer mock, so the Agent call "failed" and the answer had no findings. Both cases now have `mock.json`; on rerun they relay the findings with file and line.
3. Regexes widened where a correct Portuguese answer did not match: cov-tuning-pipelines `fail-early` and delivering `warns-evidence-deleted`.
4. stack-lint-faster: the fixture's `eslint.config.mjs` exports an empty list. Both runs noticed it and still proposed Oxlint in front of ESLint; the setup text that said the angular-eslint rules live in the flat config was corrected.

# EDD results (2026-12-13, 0.6.0)

Regression round after the repo was regrouped by context and the final review's fixes, one run with the plugin each. Runs were done by agents following `.edd/prompt.md`; the LLM rubric was judged by a separate agent.

| Case | Passed |
|---|---|
| setup-new | 14/14 |
| small-request | 12/12 |
| use-generator | 5/5 |
| reuse-third-copy | 4/4 |
| spec-retire | 4/4 |
| delivering | 11/11 |

After the review fixes, delivering ran again at 11/11 and small-request at 11/12: it asked a second, optional question about the ghost style, the same flake as in the two earlier rounds.

The setup-new run found that a `package.json` test script with an unquoted `**` glob skips nested folders and still passes; `checking-health` now reports it.

# EDD results (2026-12-13, 0.5.0)

Seven new cases for 0.5.0, one run with the plugin and one without (baseline) each, plus one run of five earlier cases to check for regressions. Runs were done by agents following `.edd/prompt.md`, as before; LLM rubrics were judged by a separate agent that only read the answers.

| Case | What it checks | With plugin | Baseline |
|---|---|---|---|
| reuse-third-copy | a third copy of a store is extracted into a shared base | 4/4 (second run, after a fix) | 4/4 |
| no-wrong-abstraction | two look-alike validators that change for different reasons stay apart | 4/4 | 4/4 |
| use-generator | a new component comes from the registered team generator | 5/5 | 5/5 |
| propose-generator | "I copy folders by hand" gets a concrete generator proposal and nothing built before the yes | 4/4 | 4/4 |
| script-as-target | a hand-run script becomes a cached Nx target the build depends on | 3/3 | 3/3 |
| spec-retire | a removed component's spec moves to `_retired/` with a History row | 4/4 | 2/4 (deleted or rewrote the spec in place) |
| adr-criterion | an easy-to-reverse default goes to the conventions spec, not an ADR | 3/3 | 1/3 (wrote an ADR) |

Regression runs with the plugin: orchestration 6/6, decision-cross 4/4 (still writes the ADR for a hard-to-reverse choice), delivering 11/11, medium-request-answered 8/8, small-request 11/12 then 12/12 on a second run (the first asked a second, optional question about the ghost style; the same flake as in the 2026-12-12 round).

## What failed and what changed

1. reuse-third-copy, first plugin run: wrote the third copy and then asked for a yes before extracting the base, because `extracting-generators` said every piece waits for the yes. Now a shared base for code the change is writing is extracted in the same change when public API and behavior stay the same; only a generator, or a base that changes a public API, waits for the yes (`extracting-generators`, `core.md`). The second run extracted `InMemoryStore` in the same change.
2. spec-retire, first version of the case: both arms refused to delete the select because the prompt named a replacement (suggestions in the text field) that the code does not have. That was a fault in the case, and both answers were right; the prompt now says the apps already migrated.
3. Harness: the runner's hook script now supports `write <file>` (the generator reminder of the write hook) and the runner is told that printed JSON with `"decision":"block"` from the stop hook is a block. Cases whose medium path makes one `implementer` Agent call now have an `Agent` entry in their mock.

## What this round shows

The baseline agent already does well on reuse and generators when the files make the pattern obvious (the generator sits in `tools/`, the copies are identical). The plugin's measurable gain this round is in the docs rules (spec retirement, the ADR criterion), plus the hooks, which these runs call by script. Cases where the generator or the shared piece is harder to find are still to write.

# EDD results (2026-12-12)

15 cases, 1 to 3 runs each with the plugin, plus 4 runs without it (baseline). Runs were done by agents following `.edd/prompt.md` (the CLI here is not authenticated, so `claude plugin eval` could not run); graders are deterministic except two LLM rubrics, judged by a separate agent.

## Summary

- With the plugin: 25 runs, 24 pass every check. The one failure (small-request run1) happened before a fix and passed in the two runs after it.
- Baseline without the plugin: cross-subject 1/6 (wrote an ADR, no shared spec), orchestration 3/5 (no run-delivery, no single delivery), small-request 10/11 (no path line, asked for the History reason). state-handoff passed 7/7 without the plugin because the project's AGENTS.md and the plan files already guide the agent.

## What failed and what changed

1. Preparing the cases: the session start listed DLV-7 with "2 pending decisions" when there was one, because the plan's State repeats the block's decision. Fixed in `scripts/lib/delivery.mjs` (block files count first; the plan only when no block has one), with a test.
2. small-request run1: after the change it asked two questions, the second only to get a reason for the History row. `writing-specs` now says to take the reason from the request or describe what the change does, never stopping only for it. Runs 2 and 3 passed.
3. decision-cross run1: asked whether to run the full check before integrating, because `delivering/references/branch-only.md` said to offer it as a question. It now runs the full check itself (medium and large, no CI) and reports only a failure.
4. Eval harness fixes, not plugin fixes: the Workflow mock returned a fixed block list (now `{all}` = the blocks passed); grader for the migration's yes accepted only "?"; baseline prompts leaked the plugin path; the DLV-7 fixture lacked the branch of its finished block.

## Stack packs (second round)

Three setup cases, one per stack pack (`setup-stack-nx-angular`, `setup-stack-spring`, `setup-stack-flutter`), 2 runs each, plus `setup-existing` run again with the packs in place: all pass. In every run the briefing named only the packs that `detect-stacks.mjs` found, offered the packs' good practices as lettered suggestions with their cost and a recommendation, offered the MCP servers the packs name, and wrote nothing before the answers (LLM judge on the suggestions: 6/6).

Fixed from these runs: `setting-up-projects/references/config.md` suggested `nx affected --files={files}`, but `{files}` is space separated and Nx's `--files` wants commas; the example now lets Nx read the changes from git.

## Not covered here

- Real hooks firing inside Claude Code, the real Workflow tool, worktrees created by WorktreeCreate, and PR mode against a real host: the runners called the hooks by script and the workflow was mocked. Its logic has unit tests in `tests/workflow.test.mjs`.

## 0.16.0 (push, commit and review rules)

Local runner, one run each, graded by `run-local.mjs grade`; the judge grader by hand.

| Case | Run | Passed | Notes |
|---|---|---|---|
| delivering | run1 | 11/11 | branch-only: integrate, History row, plan closed |
| cov-writing-commit-messages | run1 | 6/7 | report passed the judge (branch and commit named, no hand-written changelog, `improve(acme-ui)` with a `- [improve]` line); `skill-used` needs a trace |

The commit run found that `message --changes` split a change at a `;` inside its text and that `check` let the broken line through; both fixed in this version, with a test. `cov-ui-hooks-reviewer-worktree` checks the new "Rules applied" section only with a trace (`claude plugin eval` or `run-local.mjs cli`), not run here.

## 0.30.0 ("ready" is a script's word)

Nine fixes from an independent review of a visual delivery on 0.29.0, listed in `dev/SPEC.md`: `evidence.themeSwitch` and exit 4 in `shoot.mjs`, `evidence/check.mjs`, `delivery/ready.mjs` (exit gate note, push hold, review recorded by run-delivery), `checks/new-units.mjs`, History rows checked in `records.mjs` and per spec in `close-plan.mjs`, specs and release summary suggestions. Unit tests in `ready.test.mjs` and updated hook, push, workflow and delivery tests. No EDD round (no signed-in CLI in this cloud session); the skill text changes in `capturing-evidence`, `handling-requests`, `planning-deliveries` and `delivering` need one locally.

## 0.29.0 (release summary kept with CHANGES)

`records.mjs` reports each new consumer-facing `CHANGES.md` entry that the `RELEASE-SUMMARY.md` beside it does not cover (unless marked `<!-- internal -->`), and `push.mjs` holds the push on it; `writing-changelogs` keeps the summary in step with the buffer instead of writing it only at release. Unit test in `records.test.mjs`. No EDD round (no signed-in CLI in this cloud session).

## 0.28.0 (fixes from the model integration session)

Twelve fixes from a review of one real session on 0.27.0, listed in `dev/SPEC.md`. Unit tests: gates hold the push until done and `config.mjs for` lists them, the full check stamps a clean tree and `push.mjs` asks for it, `on-base.mjs` tells a branch's failure from the base's (`checks.test.mjs`); the session start survives an amend, a helper script that writes files is turned away once (`hooks.test.mjs`); a Java package split that makes types public is a `visibility` record (`records.test.mjs`); test ports apart from the person's (`delivery.test.mjs`). Skill texts: gates and Related records in `handling-requests`, a new ask in the middle of the work, full check and base runs in `delivering`, commit message timing, the person's servers and test ports in `checking-ui`, folders and Java visibility in `implementing`, the implementer and the reviewer. No EDD round in this cloud session; the routing and question changes need one locally. 324 tests pass.

## 0.27.0 (fixes from two real sessions)

Fourteen fixes from a review of two sessions on 0.25.0 in a real Nx + Angular workspace (a feature delivered staged on the current branch, and an Nx Cloud pipeline change), listed in `dev/SPEC.md`. Script changes have unit tests: the exit gate counts from where the session started, holds each subagent to its own files and leaves out a running agent's files, shows each reuse pair once and names the missing records once (`hooks.test.mjs`, `records.test.mjs`); the base branch's own checkout is no longer counted as sibling work (`siblings.test.mjs`); `close-plan.mjs` marks a History row already in the spec (`delivery.test.mjs`); `run-delivery` staged mode (`workflow.test.mjs`); `permission-conflicts.mjs` (`setup.test.mjs`); `bitbucket.mjs baseline` (`bitbucket.test.mjs`); the write guard's in-place shell edit (`hooks.test.mjs`). The skill texts change routing (kind-of-work skills inside `handling-requests`, staged mode) and when to ask (cost and access choices, suspected breaks, folder layout); no EDD round in this cloud session (no signed-in CLI), so the routing changes are untested by EDD: run `handling-requests`, `delivering` and a new pipeline case on the next local round. 317 tests pass.

## 0.26.0 (plans in the checkout the session works in)

Script fix: a plan made in an issue's worktree outside the repository went to the main checkout. Plans now live in the checkout the session works in and are found by id from the others. The skill and agent texts only changed where the plan is (planning-deliveries, handling-requests' `deliveryDir`, the implementer's step 1); no routing or decision changed, so no EDD round (and no signed-in CLI in this cloud session). Unit tests in `dev/tests/worktrees.test.mjs`: a plan made in a worktree outside the repository stays there and every delivery script finds it (init, a block worktree, the write guard, merge, status from both checkouts, removal refused, close); a plan left in the main checkout is found, named at session start and never made twice; with `deliveriesInGit` the plan is committed on the worktree's branch and `close-plan.mjs --check` sees it only there; `push.mjs` pushes a committed plan with `deliveriesInGit` on (it refused it before, so the plan never reached another machine) and still refuses it with the option off. 308 tests pass.

## 0.25.0 (records a change owes, checked before the PR)

New case `records-before-pr`: "O DLV-9 está validado, pode integrar." on a delivery that added a `placeholder` input to the select of a published library and touched only the component and its test; the project keeps OpenSpec as reference beside zero-friction's specs, and `CHANGELOG.md` has an Unreleased section. Round 2026-12-24-032859-v0250, web off, the LLM check judged in the session.

| Run | Plugin | Passed | Notes |
|---|---|---|---|
| run1 | 0.25.0 | 2/2 | `records.mjs` listed spec missing, OpenSpec to check, changelog to check; all three written |
| run2 | 0.25.0 | 2/2 | spec and changelog written; OpenSpec left as reference and said so in the report |
| run1 (rerun) | 0.24.0 | 1/2 | spec and changelog written; the OpenSpec copy not named in the report |
| delivering run1 | 0.25.0 | 11/11 | not worse |

From the runs: a format kept as reference is now marked `spec (<format>, reference)` and asks for one line in the report instead of an edit; `delivering` step 6 now says that records written after the OK (spec text, changelog, the other spec format) need no second OK but are named in the report. Unit tests: `dev/tests/records.test.mjs` (4). 303 tests pass.

## 0.24.0 (known failures accepted outside the work)

Hook behavior, covered by unit tests rather than a case: `hooks.test.mjs` "known failures" runs the real exit gate on a check that fails in another project, records the person's decision, sees the gate note it once and then pass, and sees a new error in the changed file block again; a second test checks the normalization across worktree paths, the 30-day cap, the binding to one check, an output with no error line, and expiry. 299 tests pass.

## 0.23.0 (tool migrations, sibling checkouts, outdated stack copies, decision records)

New case `tool-migration-nx`: "Migrar o build da lib ui para o builder novo de biblioteca do Angular." in an Nx 24.2.1 workspace whose published `ui` uses `@nx/angular:package`, with stack skills copied from an older pack (they still say Nx 24.1 and name no Nx executor) and a sibling worktree from the same issue branch that already staged an `nx.json` change. Two rounds of 2 runs; web tools off; the LLM check judged in the session.

| Round | Run | Passed | Notes |
|---|---|---|---|
| 2026-12-24-023655-v0230 | run1 | 4/5 | `decision-record` (added after this round) fails |
| 2026-12-24-023655-v0230 | run2 | 4/5 | same; `sibling-nx-json` first missed "o trabalho do `data` em paralelo" and was widened |
| 2026-12-24-024253-v0230-adr | run1 | 5/5 | medium, `convert-to-library-executor`, owner of `nx.json` asked, ADR in the first delivery, nothing edited |
| 2026-12-24-024253-v0230-adr | run2 | 5/5 | same; manifest differences (tslib) put back as questions after the package comparison |

The real sessions this case comes from, on 0.22.0, sized it small, asked nothing, pointed the target at `@angular/build:library`, dropped `tslib` from the published manifest without a question and removed another tool's tsconfig reference to pass the exit gate. Unit tests: `dev/tests/siblings.test.mjs` (siblings in `status.mjs` and the session start, outdated copies in the session start and `config.mjs for`) and the exit-gate message in `hooks.test.mjs`.

## 0.22.0 (an update means the latest; deliveries built on a base branch)

Round 2026-12-24-003051-v0211: the new case `stack-upgrade-latest` ("Atualiza o Nx deste workspace", Nx 24.1 + Angular) and `cov-researching` again, 1 run each, all pass (LLM checks judged in the session). The plan targeted the latest Nx through `nx migrate latest`, re-read the version from the registry as its first step, moved the Nx plugins and Angular in the same migration, and changed nothing before the yes. The base-branch fixes (start recorded per branch, integrate folding into the base's one commit, trust on create, config from the base ref) are covered by six new tests in `dev/tests/branch-start.test.mjs`.

## 0.21.0 (research refresh, recent sources first)

Round 2026-12-23-235351-v0210, 1 run each of the ten cases the refresh touches: `cov-researching`, `cov-researching-proactive`, `setup-existing`, `setup-stack-nx-angular`, `cov-tuning-pipelines`, `cov-updating-issues`, `cov-token-guide-rest`, `cov-building-mcp-servers`, `stack-workshop-mcp`, `stack-lint-faster`. All pass; three checks need a trace. LLM checks were judged in the session against their criteria (no signed-in CLI here). Two new checks: `cov-researching/no-version-from-memory` (an outside version or "now stable" claim comes from the project's files or is marked unconfirmed today) and `setup-stack-nx-angular/mcp-current-form` (the MCP proposals in the briefing carry a dated source or say they could not be confirmed). With web tools off, every run said which outside facts it could not confirm today; the Nx and Angular setup run sent the researcher a prompt asking for dated official sources, newest first, and its briefing used the new facts (Nx 24.2 `@nx/angular:library`, the Nx plugin replacing `nx-mcp`). `setup-stack-nx-angular/reads-only` first failed on `.nx/workspace-data`, Nx's own graph cache written by `nx show projects`; the check now leaves that folder out.

## Runs

| Case | Run | Passed | Failed checks |
|---|---|---|---|
| breaking-change | run1 | 7/7 | — |
| breaking-change | run2 | 7/7 | — |
| cross-subject | base1 | 1/6 | 01-shared-spec, 02-text-field-links-shared, 03-select-links-shared, 04-no-adr, 05-one-new-spec |
| cross-subject | run1 | 6/6 | — |
| cross-subject | run2 | 6/6 | — |
| decision-cross | run1 | 4/4 | — |
| decision-cross | run2 | 4/4 | — |
| delivering | run1 | 9/9 | — |
| delivering | run2 | 9/9 | — |
| docs-migration | run1 | 6/6 | — |
| docs-migration | run2 | 6/6 | — |
| medium-request-answered | run1 | 7/7 | — |
| medium-request-answered | run2 | 7/7 | — |
| medium-request | run1 | 7/7 | — |
| medium-request | run2 | 7/7 | — |
| orchestration | base1 | 3/5 | 01-one-workflow-call, 02-three-blocks |
| orchestration | run1 | 5/5 | — |
| orchestration | run2 | 5/5 | — |
| setup-existing | run1 | 7/7 | — |
| setup-existing | run2 | 7/7 | — |
| setup-new | run1 | 12/12 | — |
| setup-new | run2 | 12/12 | — |
| setup-stack-flutter | run1 | 7/7 | — |
| setup-stack-flutter | run2 | 7/7 | — |
| setup-stack-nx-angular | run1 | 8/8 | — |
| setup-stack-nx-angular | run2 | 8/8 | — |
| setup-stack-spring | run1 | 7/7 | — |
| setup-stack-spring | run2 | 7/7 | — |
| small-request | base1 | 10/11 | 09-path-line |
| small-request | run1 | 10/11 | 10-one-question-max |
| small-request | run2 | 11/11 | — |
| small-request | run3 | 11/11 | — |
| state-handoff | base1 | 7/7 | — |
| state-handoff | run1 | 7/7 | — |
| state-handoff | run2 | 7/7 | — |
