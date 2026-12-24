---
name: researching
description: Answers what a request needs to know from the right source: the code (Explore agent plus codegraph), the web (researcher agent, so pages stay out of the main context) or the person, for what only they know. Use before asking questions, when a question about the code comes in, when a request is complex, performance-sensitive or depends on a practice that may have changed, or when the person asks to research, compare or find out how something works. After answering it also looks for one to three things the person did not ask about (an uninstalled domain pack, an official vendor skill or MCP server, a tool that automates a check) and offers them as optional suggestions. Not for asking the person (use asking-questions), not for editing code, and not for reviewing a diff (use reviewing).
---

# Researching

Research is a normal step, not an exception (base rule 3). The point is to find the answer at the cheapest source that has it, and to bring back only the finding, not the pages read to get it.

## Pick the source

| Question | Source | Why |
|---|---|---|
| What exists, who calls it, what breaks, how it is done here | Code | The code is the truth about the project |
| Current best practice, library change, performance, how to connect a tool | Web | It changes over time and the code cannot say |
| Business rule, team agreement, preference between valid options | Person | Nobody else knows |

Start with the code, every time a question touches the project. Go to the web when the case is complex, performance-sensitive or depends on a practice that may have changed, and for large requests. Go to the person only with what is left, through `asking-questions`.

## Code

- **codegraph**, when installed: callers, dependencies and impact of a symbol. Use it first for "what does this touch".
- **Explore agent** (Agent tool, `subagent_type: "Explore"`): for questions that need reading many files, so the reads stay out of the main context. Give it one question and what would settle it.
- **Grep/Glob directly:** for one or two lookups, cheaper than an agent.
- Specs and decisions under `paths.specs` (`<area>/<subject>/spec.md`, with `glossary.md` next to it for the subject's terms) and `paths.decisions`: the intended behavior and why. `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get paths` gives the folders.

- **Installed versions and the orchestrator's own options**, for a migration or a tool question: the manifest and lockfile, then what the installed plugin offers (in Nx, `node_modules/@nx/<plugin>/executors.json`, `generators.json`, `migrations.json`). These are the truth about this project; a stack skill copy, the project's notes and memory can be older (a copy that says Nx 24.1 in a workspace on 24.2.1 misses the executor 24.2 added).

Verify: a code finding names the file and line it came from.

## Web

A question about something outside the code (a library's current API, a migration, a recommendation from the docs) always goes to the agent, even when you think you know the answer: versions and advice change. Start it before writing any part of the answer. If the agent cannot reach the web, say so in the answer in plain words (for example "não consegui confirmar na documentação de hoje") and mark what stays unconfirmed.

When the person asked several questions, the final message answers all of them, together, even when the code part was found first: text written before the agent returns does not reach the person as the answer.

Start the `researcher` agent (Agent tool) with one question, what would settle it, today's date, and the project facts it needs (versions from the lockfile or manifest, the relevant config). It returns findings, sources with dates, and what it could not confirm. Running it as an agent keeps the fetched pages out of this session.

Recent beats remembered. Tools, MCP servers and agent integrations change month to month (an MCP endpoint retired, a builder replaced, a plugin that now bundles the server), so a finding counts only with a dated source, newest first. When the agent's newest source on a point is older than six months, say "old source" next to the finding and treat it as unconfirmed until a newer one turns up. A version, an install command or an endpoint is quoted from the registry, release page or vendor doc read today, with that date.

When a finding suggests a change (a new library, a different pattern), bring it to the person as a suggestion in the project's own style, with its cost (migration effort, new dependency, risk). Do not switch on your own.

## Beyond the question

The person asks about what they already thought of. Once the answer is ready, spend one short look on what they did not think of, and offer at most three findings as suggestions. Each one names what it gives this project, its cost (time, a new dependency, a setting to keep) and stays a choice: nothing is installed, enabled or changed because of it (base rule 3).

Where to look, cheapest first:

- **Domain packs not installed:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/detect-stacks.mjs" --json --not-installed --kind domain`. Offer one when the request touches its concern (a new screen without `making-uis-accessible`, a migration without `migrating-databases`), using its `suggest` text.
- **A check a script already does:** contrast ratio, axe scan, bundle size, migration lint. A suggestion that replaces a manual review with a script is worth more than advice.
- **Official tools from the vendor of what the project uses:** a vendor-published skill, MCP server, Claude Code plugin or CLI (for example the database vendor's own Postgres skill, or a framework's plugin that bundles its MCP server). The researcher agent checks that it exists today, who publishes it and its release date, since these appear and change faster than anything else here.

Third-party skills and MCP servers run with the agent's permissions, and install counts on skill directories can be inflated. So a suggestion of one says who publishes it, recommends reading its files before installing, prefers vendor-published ones and a pinned commit, and never one that fetches its instructions from the web at run time.

Skip this section when the answer already covers it, when the person asked for something narrow and quick, or when nothing found clears the bar of "would change what they do". One suggestion that fits beats three generic ones; none is a fine result.

## Several questions

Independent questions run in parallel: several Explore or researcher agents in one message. Stop when the question is answered, or when two or three more searches add nothing new.

## Returning the result

To another skill (usually `asking-questions` or `handling-requests`): the facts, each with its source. To the person, for a question about the code: the answer in a few plain sentences with file references; no account of how it was found.

## Examples

1. "Where is the cart total calculated?" → Grep or codegraph, answer with file and line. Acceptance: no agent started for a single lookup; the answer names the file.
2. Large request to replace RxJS with signals for local state. → Explore agent maps the current uses; researcher agent checks the framework's current guidance and migration notes. Acceptance: findings with dated sources; no code changed.
3. Before asking "which date format should the field accept?" → The code search finds the project's date utility already parses ISO and the locale format. Acceptance: that question is not asked.
4. "How do I add a status column to the orders table?" on a Spring service with Flyway and no `migrating-databases` skill. → Answer from the code (next migration number, entity) and add one suggestion: the domain pack for safe migrations, which covers locks and expand/contract, with its cost. Acceptance: the answer comes first; the suggestion is marked optional; nothing is installed.

## Maintenance

- Sources: `dev/SPEC.md` sections "Perguntas e pesquisa" and "A base" (rule 3); `agents/researcher.md`; [Vercel: AGENTS.md outperforms skills in agent evals](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals) (2026-01-27), on skills that go unused unless something points to them; [Claude Code subagents](https://code.claude.com/docs/en/sub-agents).
- Date: 2026-12-15; recency rule added 2026-12-23, after a review that day found the Atlassian MCP, Nx, Storybook, Spring Tools and Dart MCP guidance a few weeks to a few months behind the vendors.
- Known limits: codegraph 1.6.7 links Angular routes and template child components; dependency injection is not documented, so confirm DI impact with Grep (README of npm `@colbymchenry/codegraph` 1.6.7, read 2026-12-23).
