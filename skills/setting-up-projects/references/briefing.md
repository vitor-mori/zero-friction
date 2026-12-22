# Briefing

## Contents

- [Shape of the message](#shape-of-the-message)
- [Items](#items)
- [New empty project](#new-empty-project)
- [Example](#example)

## Shape of the message

One message, in the language the person writes in, with three parts:

1. **What I found:** five to ten short facts from step 1 ("pnpm and Nx 21", "tests with Vitest", "remote on Bitbucket", "issue keys like PRT-123 in the commits"). A wrong fact is cheaper to fix here than after generation.
2. **What I'll generate:** one line per file or folder, with the stack skills and domain skills by name.
3. **Questions:** numbered, each ending with "Recommended: …" and the reason in half a sentence. Close with "Reply yes to accept all, or give the number and your answer."

Plain words: "pull request", "delivery branch", "tracker" are fine; explain any plugin term the first time in half a sentence ("delivery plan, the temporary file that tracks one piece of work").

## Items

Ask an item only when its answer changes what gets generated; skip it, or state it as a fact, when the code already answers it, or when the person's user file already holds the answer (`config.mjs list --origin` marks it `[user]`).

**Where the answer goes.** Items 3 (plan age and evidence formats only), 4 and 9 are personal choices: ask "this project only, or your default for every project?" with "your default" recommended, and write a default with `config.mjs set <key> <value> --user`. Item 1b splits: the events and the comment template may be the person's default (`--user`), but mode `auto` goes only to the project file, because it lets the agent write where the whole team reads. RTK (item 9) has no config key: the user file records the answer as `setup.rtk` so the next setup states it. Everything else describes this project and goes into the project file. A team choice the person repeats in every project (PR per delivery, plans in git) still goes to each project file, because teammates read that file and never the person's own.

| # | Item | Recommended answer | Skip or state as fact when |
|---|---|---|---|
| 1 | Tracker and how to connect it (official MCP, CLI or API, with cost) | The tracker found in commits, through its official MCP when one exists | No issue keys anywhere and the person never mentioned one: state "no tracker" |
| 1b | What happens on an issue the person hands over (`issueUpdates`): which events write to it (comment at the end of each implementation with what was done, link the PR and spec, move the status, assign, mirror the plan's items) and whether each write asks first (mode `ask`) or happens on its own (mode `auto`, the team's standing yes for this project). Show the status names found in the tracker when the connection can list them | Mode ask, with a comment when an implementation ends and the PR linked when it opens; auto only when the team agrees that the agent writes to the issue without asking | No tracker. Stated as a fact when the user file already holds `issueUpdates.on` (the events), but mode `auto` is always asked here, because it only counts in the project file |
| 2 | PR per delivery, or a delivery branch integrated by script | PR when the remote is on a known host and a connection option works; delivery branch otherwise | Never skipped |
| 3 | Delivery plans in git or ignored, where evidence (screenshots, videos) lives and where it is attached (tracker issue, PR, both); the other evidence defaults (viewports, themes, side-by-side before/after, video up to 30 s) shown in one line to change if wanted | Plans ignored (cleaner); in git only when the person continues work on another machine. Evidence in the delivery folder (`paths.evidence` empty): the repo stays light, the tracker issue or PR holds the evidence once delivered, and the local copy goes away with the plan. A folder outside the deliveries folder only when the team wants evidence kept in the repo. When video is on and `check-recorder.mjs` exits 1, add that recording needs `npx playwright install ffmpeg` once per machine, CI included, and that without it the flow becomes numbered frames | Never skipped |
| 4 | Language of specs and history, and of release text and PRs | The language the person writes in, as a code such as `pt-BR` (not English by default) | Almost always: state it as a fact ("specs and release text in Portuguese, the language you write in"). Ask only when the person's language cannot be told (for example a one-word message). When existing docs are in another language, state that new text follows the person's language and old docs stay as they are |
| 5 | The projects and the type of each: app, or library used by other projects (a library gets `authoring-skills` for usage skills and the changelog flow). A workspace can mix both; in Nx the list comes from `nx-projects.mjs` | What the code shows (publish config, library build target, Nx project type) | The code makes every type obvious: state the list |
| 6 | Playgrounds and what each covers (shell, routes, federation) | The apps found, each mapped to what it renders | No UI, or no app besides the library |
| 7 | Design system sources, each with its role, and how often to sweep (on the machine, cloud routine, pipeline job). List each source found (Figma file, Claude artifact, Storybook, tokens file) with `design-reference` (where the design comes from) or `component-check` (where built components are checked, such as a public Storybook) | The sources found, each with the role its use suggests; weekly sweep on the machine | No UI |
| 8 | Pipeline guide (`tuning-pipelines`) and Nx Cloud (only when Nx is in use) | Offer the guide; Nx Cloud only if the workspace uses Nx and the pipeline is slow | No CI files |
| 9 | Install RTK, which compacts shell output (`addons.rtk`). Say whether it stays in this project (the plugin's hook, when `rtk rewrite` exists) or changes the global settings of every project on this machine | No for now; turn it on after an eval shows the gain | Never skipped when the stack could use it; stated as a fact when the user file already has `addons.rtk` |
| 10 | For each docs format found: migrate, keep as reference, leave alone. On a rerun with `counts.flatSpecs` above zero: move the flat specs to one folder per subject (`spec-layout.mjs`) | Migrate when the format is OpenSpec, mattpocock or Spec Kit and the docs are current; keep as reference when they are old or partial. Flat specs: move, in their own PR | No docs found and no flat specs |
| 11 | For a custom docs folder: what is it (show two or three sample file names and a first line of each) | Your best reading of the sample | Not custom |
| 12 | Stack packs found by `detect-stacks.mjs`: which to install, and for each one the few suggestions where the project differs from the pack's good practice, each with its cost in a few words, the ones recommended for later included (a suggestion without a cost cannot be weighed). Four or five suggestions at most: drop the ones that matter least | Install every pack found; adopt the suggestions that cost little now, leave migrations for later | No pack matched |
| 12b | Domain packs found by `detect-stacks.mjs` (`kind: domain`): accessibility, screen composition, web performance, API design, security, migrations, observability. One line each: why it fits this project (the signal and the pack's `suggest` text) and what it adds. A domain pack carries good practice and the checks for one concern; it never changes the code on its own, and its "This project" section records the level the team wants (for example WCAG 2.2 AA, or which data must never be logged) | The pack's `suggest` text applied to this project: usually yes for accessibility and composition when there are screens, migrations when there is a migrations folder, security and API design for a service others call; later for observability before the first production deploy and for web performance in an internal tool. Two or three questions at most: group the packs with the same recommendation in one line | No domain pack matched |
| 13 | Add-ons to install and wire now, from `addons.mjs plan`: codegraph, the official MCP servers the installed packs name (`mcp` in `stack.json`), RTK when item 9 is yes, and for cloud sessions `addons.cloud.install`; one line each with what it writes. The yes lets setup install them unattended | codegraph for this project only, with its prompt hook and telemetry off; MCP servers for the workspace tool and the main framework, the rest only when the person uses them; cloud install only when the person uses Claude Code on the web | Never skipped; when `plan` has nothing to do, state it as a fact |
| 14 | Adopt Nx, when the workspace does not use it (any language, and any command can be a target). Benefit: local and remote cache, `affected` runs only what a change touches, one way to call every task (`nx run-many -t lint test build`), scripts as cached targets. Cost depends on the stack, so name the row that fits: **JS/TS** a `nx.json`, minutes with `nx init`, scripts keep working; **Gradle** the official `@nx/gradle` plugin adds the `dev.nx.gradle.project-graph` plugin to the build files, needs Java 17+, Gradle 8+ and Node; **.NET** official plugin, needs Node next to the SDK; **Maven** official but experimental, Java 17+, Maven 3.6+ and a root `pom.xml`; **Python, Go, Rust** community plugins, check they are maintained; **Flutter/Dart** no plugin, a hand-written `project.json` per package with `nx:run-commands`. Always: Node in the toolchain, CI changes, the team learning the commands. Do not use `nx init --aiAgents`, because it installs agent files this plugin already manages | Offer it as a suggestion with the row's cost; recommend yes when there are several projects, several languages or the build or CI is slow, "later" for a single project in one build tool (one Gradle or Maven project already caches on its own). Never adopt it on the setup's own initiative: a yes becomes a separate delivery, not part of setup | The workspace already uses Nx; or the person said no before (rerun) |
| 15 | Engine for the repeated-code check at the end of each block (`reuse.scan`) | `builtin` (no install, compares the change against the project's files). Offer `jscpd` (JS/TS and many languages, `npx jscpd`) or PMD CPD (Java, `pmd cpd`) only when the project already runs one or the repository is large | Almost always: state "builtin" as a fact; ask only when jscpd or PMD CPD is already in the project |

State as facts, not questions: the commands that will go into the config, the generators found (`reuse/list-generators.mjs`) that go into the `generators` registry, the stack skills to generate, codegraph installed for this project, the `docs/` areas.

## New empty project

Keep items 2, 3, 5 and 1, in that order of importance (item 5 asks app or library), and state item 4 as a fact. Everything else waits until the project has code; a rerun of setup picks it up.

## Example

> **Found:** pnpm, Nx 21 with 3 Angular libraries and 1 app (`apps/showcase`), Vitest, ESLint and Prettier, Storybook 9, remote on Bitbucket, Jira keys like PRT-123, `openspec/` with 8 specs and 15 changes. Specs, history and release text in Portuguese, your default for every project.
>
> **I'll generate:** `.zero-friction/config.json`; stack skills from the plugin's packs `working-in-nx`, `working-in-angular`, `linting-and-formatting`, `using-component-workshops`, filled with this project's files and commands; `.worktreeinclude`; `projects` with the 4 Nx projects (3 libraries, 1 app); `docs/specs/` (foundations, shared, components, packages, project; one folder per subject), `docs/adr/`, `docs/GLOSSARY.md`; the zero-friction block in `AGENTS.md`. codegraph gets installed for this project only.
>
> 1. Jira through the Atlassian MCP? Recommended: yes, the same connection serves Bitbucket.
> 1b. When you hand me a Jira issue, I comment on it with what was done at the end of each implementation and link the PR when it opens, showing you the text first each time? Recommended: yes; say "no need to ask" to let me write those two on my own in this project.
> 2. One PR per delivery, opened and merged through the Atlassian MCP? Recommended: yes.
> 3. Keep delivery plans out of git, with screenshots and videos in the delivery folder and attached to the Jira issue when delivered? Recommended: yes, the repo stays light; set an evidence folder only if you want them kept in the repo.
> 4. `apps/showcase` is the playground for the shell and routes? Recommended: yes.
> 5. Design system sources: the Figma file linked in the README as design reference, and the tokens in `libs/tokens/src/tokens.json` as design reference for the tokens check, swept weekly on this machine? Recommended: yes.
> 6. Install RTK? It changes settings for every project on this machine, so I'll keep the answer as your default for the next setups. Recommended: no for now.
> 7. OpenSpec: migrate (shown as a list for your OK first), keep as reference, or leave alone? Recommended: migrate.
> 9. Suggestions from the stack packs: (a) Nx tags and the module-boundary rule, about an hour plus fixing current violations; (b) Oxlint in front of ESLint, minutes, faster per-file hook; (c) Angular zoneless, a migration per app. Recommended: adopt b now, a and c later.
> 10. Official MCP servers for Nx and Angular? Recommended: yes.
> 11. Domain packs: `making-uis-accessible` and `composing-screens` (the library renders UI, and they add a contrast script and the states every screen needs). Recommended: yes for both; `keeping-pages-fast` later, because the library has no public app of its own.
>
> Reply yes to accept all, or give the number and your answer.
