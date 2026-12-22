---
name: promoting-machine-memory
description: Moves what agents saved about the project into memory that stays on one machine (Claude Code auto memory in ~/.claude/projects/<repo>/memory, CLAUDE.local.md, subagent memory with user or local scope, global CLAUDE.md, GEMINI.md, Codex memories) into the project, where every machine and every agent reads it. Lists each note, sorts it as a project rule, a personal preference or stale, and after the person's yes writes the project ones into the right stack skill's "This project" section or the notes block of AGENTS.md (specs and ADRs through their own skills), then removes them from the machine with a backup. Use when the person says an agent behaves differently on another machine, asks to "move memories to the project", "clean up Claude's memory", "why does it know this only here", or when the session start reports notes that live only on this machine. Not for writing a new skill from scratch (authoring-skills), finding repeated work to automate (improving-friction), or the person's own claude.ai memory.
---

# Promoting machine memory

Agents learn things while they work ("run Nx with NX_DAEMON=false here", "the API client lives in libs/core/http") and Claude Code saves them, by default, in auto memory under `~/.claude/projects/<repo>/memory/`. That folder is on one machine and only Claude reads it, so the same project behaves differently on another machine or with another agent. Project knowledge belongs in versioned files: skills (read by Claude Code, Copilot and Cursor's successor from `.claude/skills/`, and by Codex, Copilot and others from `.agents/skills/`) and `AGENTS.md` (read by nearly every agent). The base rules already tell agents to write there first; this skill moves what was saved before.

## 1. List

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" list --entries
```

It only reads. Each note has an id (`<source>:<file>:<line>`). Sources marked "this project only" were written for this repository; "every project" files (global `CLAUDE.md`, `GEMINI.md`, Codex memories, subagent memory with user scope) apply everywhere, so take from them only the lines that name this project or its code. A file the agent cannot read, or that holds credentials, stays out: say which and move on.

## 2. Sort each note

| Kind | Example | Goes to |
|---|---|---|
| Rule for one stack or tool here | "nx needs NX_DAEMON=false in this repo" | `skill:<stack skill>` (its "This project" section); `config.mjs for <file>` names the stack skills of a file |
| Rule every agent needs | "never run tsc directly; it writes .d.ts into libs/" | `agents` (the "Project notes" block of `AGENTS.md`) |
| Fact about a subject's behavior | "the select closes on Escape by design" | its spec, through `writing-specs` (one History row) |
| Decision that crosses subjects | "all HTTP goes through RequestService" | an ADR, through `recording-decisions` |
| Personal preference or a path on this machine | "I like short answers", "repo cloned at D:\work" | `keep`: stays on the machine |
| Stale or already in the code or docs | a rule a lint now enforces, a fixed bug | `drop` |

Rewrite each note you move in the project's words: a rule and its reason in one or two lines, with no names of people, no tokens or secrets, and nothing personal. A note that contradicts the code or a spec is not promoted: say so, because one of them is wrong.

## 3. Ask once

Show the sorted list to the person in one numbered message: the note as rewritten, where it goes, and "keep" or "drop" for the rest, with a recommendation so that "yes" accepts all. Say that removing notes from the machine is the last step and keeps a backup. Promoting writes into versioned files, so it is a change like any other: in a project with zero-friction set up it goes through `handling-requests` as a small delivery.

## 4. Apply

Write the plan as JSON in `.zero-friction/memory-plan.json` (one entry per note: `id`, `to` as `skill:<name>`, `agents`, `keep` or `drop`, and the rewritten `text`), then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" promote --plan .zero-friction/memory-plan.json            # dry run
node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" promote --plan .zero-friction/memory-plan.json --apply --remove
node "${CLAUDE_PLUGIN_ROOT}/scripts/memory/machine-memory.mjs" reviewed
```

The script writes under `.claude/skills/` through Bash because Claude Code asks for approval before its own tools change `.claude/`. It writes the project files first and only then removes the promoted and dropped notes from the machine, copying each changed file to the backup folder it prints. A note that changed since `list` is left in place. A stack skill that does not exist yet is drafted and installed through `setting-up-projects` (`install-stack-skills.mjs --drafts`) before promoting into it. Delete `.zero-friction/memory-plan.json` afterwards. Specs and ADRs go through their own skills, not the script.

`reviewed` records the date in the person's user config folder, so the session start mentions only notes written after it.

## 5. Keep it from happening again

Offer, as one more numbered question with its cost, turning off auto memory for this project with `"autoMemoryEnabled": false` in `.claude/settings.json`: agents then write what they learn straight into the project, as the base rules ask, and nobody's machine drifts. Cost: Claude stops keeping its own notes between sessions here, including personal ones; they can still live in the person's global `~/.claude/CLAUDE.md`. Recommended when the project is shared and the notes found were mostly project rules; not when they were mostly personal. Change the file only on the yes.

## How to verify

- `machine-memory.mjs list --since-review` prints nothing for the project after `reviewed`.
- Each promoted note appears once in its target (the script does not add a line already there), and `git diff` shows only the "This project" sections, the `AGENTS.md` notes block, specs or ADRs.
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/lint-skill.mjs" .claude/skills/*` still passes.

## Examples

1. Auto memory has "pnpm nx needs NX_DAEMON=false here" and "user prefers answers in Portuguese". → Plan: the first to `skill:working-in-nx`, the second `keep`. Acceptance: after `--apply --remove`, the Nx skill's "This project" section has the rule, the preference stays in auto memory, and the backup path is printed.
2. `CLAUDE.local.md` says "never commit to master; open a PR". → To `agents`, because every agent needs it. Acceptance: `AGENTS.md` gains a "Project notes" block between `zero-friction:notes` markers with the rule; the zero-friction docs block is untouched.
3. A note says "the button's default color is primary", but the spec says secondary. → Not promoted; the person is asked which is right. Acceptance: no write until they answer.

## Maintenance

- Sources: [Claude Code memory](https://code.claude.com/docs/en/memory) (auto memory per repository on the machine; `autoMemoryEnabled`, `autoMemoryDirectory`), [subagent memory scopes](https://code.claude.com/docs/en/sub-agents) (user, project, local; "use project as the default"), [AGENTS.md](https://agents.md/), [Agent Skills](https://agentskills.io), [Codex memories](https://learn.chatgpt.com/docs/customization/memories.md), [Gemini CLI auto memory](https://geminicli.com/docs/cli/auto-memory/), [VS Code agent memory](https://code.visualstudio.com/docs/agents/memory). Read 2026-12-22.
- Written 2026-12-22.
- Known limits: the auto memory folder name is derived from the repository path the way Claude Code did on that date (every character other than a letter or digit becomes `-`); `list --json` prints the folder it looked in. Copilot keeps its memory in the cloud and Cursor's successor keeps user rules in the account; neither is reachable from a script, so ask the person to paste those notes.
