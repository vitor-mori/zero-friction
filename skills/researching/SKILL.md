---
name: researching
description: Answers what a request needs to know from the right source: the code (Explore agent plus codegraph), the web (researcher agent, so pages stay out of the main context) or the person, for what only they know. Use before asking questions, when a question about the code comes in, when a request is complex, performance-sensitive or depends on a practice that may have changed, or when the person asks to research, compare or find out how something works. Not for asking the person (use asking-questions), not for editing code, and not for reviewing a diff (use reviewing).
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

Verify: a code finding names the file and line it came from.

## Web

A question about something outside the code (a library's current API, a migration, a recommendation from the docs) always goes to the agent, even when you think you know the answer: versions and advice change. Start it before writing any part of the answer. If the agent cannot reach the web, say so in the answer in plain words (for example "não consegui confirmar na documentação de hoje") and mark what stays unconfirmed.

When the person asked several questions, the final message answers all of them, together, even when the code part was found first: text written before the agent returns does not reach the person as the answer.

Start the `researcher` agent (Agent tool) with one question, what would settle it, and the project facts it needs (versions from the lockfile or manifest, the relevant config). It returns findings, sources with dates, and what it could not confirm. Running it as an agent keeps the fetched pages out of this session.

When a finding suggests a change (a new library, a different pattern), bring it to the person as a suggestion in the project's own style, with its cost (migration effort, new dependency, risk). Do not switch on your own.

## Several questions

Independent questions run in parallel: several Explore or researcher agents in one message. Stop when the question is answered, or when two or three more searches add nothing new.

## Returning the result

To another skill (usually `asking-questions` or `handling-requests`): the facts, each with its source. To the person, for a question about the code: the answer in a few plain sentences with file references; no account of how it was found.

## Examples

1. "Where is the cart total calculated?" → Grep or codegraph, answer with file and line. Acceptance: no agent started for a single lookup; the answer names the file.
2. Large request to replace RxJS with signals for local state. → Explore agent maps the current uses; researcher agent checks the framework's current guidance and migration notes. Acceptance: findings with dated sources; no code changed.
3. Before asking "which date format should the field accept?" → The code search finds the project's date utility already parses ISO and the locale format. Acceptance: that question is not asked.

## Maintenance

- Sources: `docs/SPEC.md` sections "Perguntas e pesquisa" and "A base" (rule 3); `agents/researcher.md`; [Claude Code subagents](https://code.claude.com/docs/en/sub-agents).
- Date: 2026-12-12.
- Known limits: whether codegraph understands Angular templates and dependency injection is not yet confirmed (spec, "Não confirmado"); for those, confirm impact with Grep too.
