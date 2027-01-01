# Stacks with no pack, and empty folders

The plugin ships packs for a few stacks; every other language, framework or runtime gets a project skill that setup researches and writes. The skill has to catch the stack's caveats before they reach production, the way a pack does, so it is held against the same dimensions.

## Contents

- [What detect-context gives](#what-detect-context-gives)
- [Research per part](#research-per-part)
- [The dimensions](#the-dimensions)
- [Writing the skill](#writing-the-skill)
- [Empty folder](#empty-folder)
- [During the work](#during-the-work)

## What detect-context gives

`node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-context.mjs" --json` lists each stack part with `pack` (null when no pack covers it), `projectSkill` (a project skill that already names it), `dimensions` (which of the list below apply to its kind) and `seeds`: caveats the plugin already knows for that stack, such as Lit's cost of rendering thousands of components. Seeds are where the research starts, never the finding: each is confirmed, dated or dropped. `withoutSkill` is the list to research. The same result lists protocols, databases, AI APIs, connections and `missing` (see connections.md in this folder); each protocol, database or AI entry names the domain pack that covers it (`designing-apis`, `working-with-databases`, `building-ai-features`), and setup offers those packs in briefing item 12b instead of writing their content again.

## Research per part

Research is sized to what the briefing needs, not to the list's length:

- **Only parts with real code weight:** a part the project uses in a handful of files, a dev tool, or a transitive dependency gets no researcher; its line in the skill comes from the seeds and the code, marked "not researched".
- **At most three researchers** for setup, started in parallel in one message. More parts than that share a researcher by area (the two frontend parts in one brief), heaviest first; what is left is said in the report as a limitation, with the rerun that covers it.
- **Reuse before research:** a pack's or project skill's facts with a dated source under six months old are stated as they are, with their date; only older ones, and what the pack does not cover, are researched again.

Each researcher gets: the part and its version from the lockfile or manifest, how this project uses it (two or three file paths), today's date, the dimensions that apply and the seeds. Ask for:

1. The current stable version and what changed since the project's version (breaking changes, deprecations), from the release page or registry.
2. The caveats: behavior that works in a demo and fails at scale, in production or for some users. For each, when it shows up, and the cheapest way to catch it early (a lint rule, a test, a measurement, a command, a hook).
3. Per dimension, the two or three practices the framework's own docs recommend, with the check for each.
4. The vendor's official AI tooling: an MCP server, an agent skill, a Claude Code plugin or a documented `llms.txt`, with publisher and date.
5. The standard commands for test, lint, format, build and type check, when the project does not show them.

A finding counts with a dated source, newest first (`researching`, "Web"). When a researcher cannot reach the web, the skill is still written from the seeds and the code, each claim marked "not confirmed", and the report says so.

Once the findings are in, read the code for the caveats they name (Grep for the patterns, a look at the two or three files that use the stack most). Each hit goes into the briefing's "What I found" with its file and the fix in a few words; the person decides whether it becomes a backlog item. Setup changes no code.

## The dimensions

Each applies only when the part's kind has it (`dimensions` in the result). For each, the skill names what to watch in this stack and how to check it, or says plainly that it does not apply.

| Dimension | What the skill answers | Typical check |
|---|---|---|
| Performance | What gets slow with real data or many users: rendering many items, re-renders, blocking the event loop, N+1, cold starts, bundle size | A measured test (render 1,000 items, count queries), a bundle budget, a profiler command |
| Security | The stack's own injection and auth pitfalls, unsafe defaults, secrets on the client | The framework's security linter, a denial-path test |
| Accessibility | How labels, focus and ARIA work in this UI technology (shadow DOM, canvas, native widgets) | axe on a story or page, keyboard test |
| UI and UX | The design system and component library in use, states every screen needs | `composing-screens` plus the stack's component idiom |
| Cost | What this stack bills or makes expensive (server rendering per request, functions, images, tokens) | `keeping-costs-down` estimate |
| Observability | How errors and traces leave this runtime (the stack's OpenTelemetry or error SDK) | An error reaches the configured sink in a local run |
| Development speed | The fastest loop: affected tests, watch mode, the stack's cache, generators | A command that runs only what changed |
| AI tooling | The vendor's MCP server, agent skills or docs for agents, and what agents get wrong about this stack | Whether the MCP server answers; the common mistakes listed as caveats |

Protocols (HTTP, GraphQL, gRPC, WebSocket, SSE, queues), databases and AI APIs have their caveats in the domain packs; the stack skill names only what this stack adds (the Go gRPC client's deadline, the Lit element that renders a WebSocket feed).

## Writing the skill

Start from `${CLAUDE_PLUGIN_ROOT}/scripts/setup/templates/stack-skill.md`, in `.zero-friction/stack-skills/<name>/SKILL.md`, following `authoring-skills`:

- **Name** by the activity, in the project's convention (`writing-lit-components`, `working-in-go`).
- **Frontmatter:** `name`, `description` (with the stack's trigger words and "Not for"), the template's `metadata` line (`written-by: zero-friction setup`, which lets `check-stack-skills.mjs` hold the skill to this shape), and `paths` with the globs of the stack's files (`**/*.go`, `go.mod`), so Claude Code lists the skill once such a file is touched. No `model` or `effort`: on a skill Claude loads, effort holds for the rest of the turn and overrides the person's own level.
- **Caveats** is the section that earns the skill: each caveat in one line with when it bites and its check. A caveat with no check says "no automatic check found" and what to look at in review. The `reviewer` applies this section to every diff the skill maps.
- **This project:** the real pattern files and commands.
- **Examples** with acceptance criteria, then `node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" init <name>` writes its eval cases.
- **Maintenance:** every source with its date, the date written, what was not confirmed.

Each check that can run as a command goes into the config too: an `affectedChecks` entry or a `gates` line only when it is cheap and the person accepted it in the briefing; otherwise it stays in the skill for the reviewer.

## Empty folder

`empty: true` means there is nothing to read, so the goal is the input. When the person's message does not say what the project is for, who uses it and on which devices, the briefing asks that first, in one question, and stops. With the goal known:

1. Research, with two or three researcher agents in parallel: current stacks people use for that kind of product (dated, newest first), the protocols it needs (a realtime chat needs WebSocket or SSE; an offline mobile app needs sync), the database kind, hosting and its billing model, and the vendor MCP servers and skills for each option.
2. Briefing: two or three stack options with a recommendation, each with its cost (learning, hosting, lock-in), the caveats that matter for this goal, and the decisions that are the person's (mobile native or web, managed or self-hosted database). Setup does not scaffold or install the chosen stack: that is a first delivery after the yes.
3. After the yes, start one researcher per part of the chosen stack, in parallel, as "Research per part" says (the goal's research compared options; it did not collect each part's caveats with their checks), then generate what the empty-project briefing covers (config, docs, `AGENTS.md`) plus the skills for the chosen stack, so the first delivery already has its caveats. Commands stay empty until the scaffold exists; a rerun of setup fills them.

## During the work

- **A new stack part appears** (a dependency with no pack and no project skill): `checking-health` lists it from `withoutSkill`, and `researching` offers the skill with its cost.
- **A bug or review fix traced to a stack's behavior** becomes one more line in that skill's Caveats, with its check (`improving-friction`).
- **A caveat turns out wrong or outdated:** fix the line and its source date; a caveat nobody can confirm after research is dropped and said so.
