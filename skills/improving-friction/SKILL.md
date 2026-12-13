---
name: improving-friction
description: Finds repeated work in a project and removes it with the cheapest piece (a rule in a project skill, a config value, a script, a hook, an MCP server or an agent), after the person's yes. Looks for the same shell command typed again and again, the same question asked across deliveries, a manual step that always follows another, and a fix the reviewer keeps asking for, in spec histories, plans, review comments and, with permission, session logs. Records each improvement in .zero-friction/friction-feedback.md as local or generalizable, and sends the generalizable ones to the plugin's repository as one issue, rewritten in agnostic terms and approved once by the person. Use when the person asks what to automate, how to reduce friction or improve the workflow, why the same thing keeps happening, or to send friction feedback. Not for checking that the setup works (checking-health), writing a skill already decided on (authoring-skills), or running an eval suite (running-evals).
---

# Improving friction

Repeated work is a sign that a piece is missing: a command typed by hand ten times wants a script, a question asked in every delivery wants a config value or a rule, a fix the reviewer always requests wants a lint rule or a line in a stack skill. This skill finds those patterns, fixes the project's own flow after the person says yes, and keeps a record that can travel back to the plugin when the fix would help any project.

In a project that uses the plugin, this skill does not run EDD (eval-driven development). Measuring takes runs, money and a baseline, and the evidence that something repeats is already the reason to fix it. EDD runs here only when the person asks for it, or when the piece is an MCP server (`building-mcp-servers` measures it). Improvements that go into the plugin are measured in the plugin's own repository, with its eval suite.

## 1. Collect the evidence

Read, cheapest first:

- **Spec histories:** the History tables in `<paths.specs>/<area>/<subject>/spec.md` (`node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get paths.specs`). The same reason in several rows ("missing aria-label", "raw color instead of token") is a pattern.
- **Open plans and their decisions:** `.zero-friction/deliveries/*/plan.md` and block files. Closed deliveries leave no plan and, by default, no local evidence (it was attached to the issue or PR); kept evidence, when `paths.evidence` is set, stays under that folder. The same pending decision in different deliveries is a question the project could answer once.
- **Decisions:** `paths.decisions`, for rules that exist on paper but keep being broken.
- **Review comments:** recent merged PRs through the host connection in the config (read only), and `git log` messages of fix commits after review. The same request from the reviewer across PRs is a pattern.
- **Session logs,** only with permission, because they hold whole conversations: `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/find-repeated-work.mjs" --json` (add `--dir <path>` when the logs are not in the default `~/.claude/projects/<project>/`). It lists repeated shell commands and repeated questions with counts.
- **Earlier feedback:** `.zero-friction/friction-feedback.md`, so a pattern already handled is not proposed again.

Ask for the log permission in the same numbered message as anything else you need, with a recommendation. Without it, work from the other sources and say in one line that logs were not read.

A pattern counts when it shows up at least three times, or in at least two different deliveries. Fewer is noise; say nothing about it.

## 2. Pick the piece

One piece per pattern, the cheapest that removes it. A skill keeps judgment and a sequence of steps, a hook keeps a guarantee, a script runs a defined operation, an MCP server holds an operation with defined input and output that several clients use or that needs a running process, and an agent takes a task that would fill the main context.

| Pattern | Usually becomes |
|---|---|
| The same command sequence typed by hand | A script under the project, or a `commands` entry in the config |
| A check people forget | A hook, or a command added to `affectedChecks` |
| The same question in several deliveries | A config value or a rule in a stack skill, so the answer is recorded once |
| A fix the reviewer keeps requesting | A lint rule when the tool can catch it; otherwise a line in the stack skill the implementer loads |
| A behavior that applies to every request | A line in the project's AGENTS.md block now; generalizable feedback for the plugin's base rules |
| A long task that floods the context | A project agent |
| An operation several tools need at once | An MCP server (rare) |

Check before proposing: does a skill, script or hook already do this (`ls ${CLAUDE_PLUGIN_ROOT}/skills ${CLAUDE_PLUGIN_ROOT}/scripts` and the project's `.claude/`)? Then the fix is to the existing piece in the project, or to why it is not being used.

Every piece is built in the project (`.claude/skills/`, `.zero-friction/config.json`, project scripts and hooks). A config value can be global or belong to one project in `projects` (its own `commands`, `stackSkills` or `sizing`); check the current value with `config.mjs get <key>` or `config.mjs for <file>` before proposing one. Never edit the plugin's files from a project; when the plugin itself should change, that is what the feedback in step 5 is for.

Mark each piece **local** when it only makes sense here (this project's commands, names, business rules) or **generalizable** when any project with the same kind of stack would want it.

## 3. Present and wait

One message in the person's language: the proposals, numbered, each with the pattern (how many times, two sources: file and line, PR link or log date), the piece (kind, name, where it lives, what it does in one sentence), its cost (a dependency, a hook on every edit, tokens in every session), local or generalizable, and a recommendation (create, adjust the existing piece, or skip) with the reason in half a sentence. Proposals with weak evidence are left out rather than listed as "maybe".

## 4. Build and record

After the yes, build each piece with the matching skill (`authoring-skills` for skills and agents, `building-mcp-servers` for MCP servers, `handling-requests` for scripts, hooks and config changes). Then record it:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/send-feedback.mjs" record --pattern "<what repeated, with counts>" --piece "<kind and name>" --where "<path>" --scope local|generalizable
```

The file `.zero-friction/friction-feedback.md` is the project's record of what was improved and why; keep it in git with the rest of `.zero-friction/` except deliveries.

## 5. Send the generalizable items

When there are unsent generalizable items (`send-feedback.mjs pending`) and the person asks to send feedback, or at the end of step 4 as one question with a recommendation:

1. **Rewrite each item in agnostic terms.** The text describes the kind of friction and the kind of piece that removed it, for any project. Remove business rules, code, file paths of this project, internal names (product, client, team, component, token and repository names), issue keys and spec excerpts. Keep the stack only at the level of its public name ("an Angular library", "an Nx workspace") when it matters. Example: "Same `pnpm nx run showcase:serve --port=4301` typed 14 times" becomes "The command that starts the component playground was typed by hand in most sessions; a `start` entry for the playground in the config removed it."
2. **Show the final text once:** the issue title and body exactly as they will be sent, and the repository (`vitor-mori/zero-friction`). Ask for one yes. Nothing is sent before it; an edit from the person changes the text and is shown again.
3. **Send** with the approved text saved to a file in the session's scratch folder:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/send-feedback.mjs" send --items FF-2,FF-4 --title "<title>" --body-file <file> --json
```

- Exit 0, `via: "gh"`: the issue is open and the items are marked with its link.
- Exit 3, `via: "mcp-or-link"`: `gh` is missing or not signed in. If the GitHub MCP is connected, call its create-issue tool with the `mcp` fields from the output, then `send-feedback.mjs mark --items <ids> --url <issue url>`. Otherwise give the person the `link` (a prefilled new-issue page they open and submit) and run `mark --items <ids> --link <link>`.

4. Report in one line: the issue link (or that the link was given) and which items were sent.

## Examples

1. Session logs show `pnpm nx run showcase:serve --port=$(...)` typed 14 times across 6 sessions. → One proposal: a `ui.playgrounds` entry with its `start` command, generalizable. After the yes, the config is edited and `record` adds FF-1. Acceptance: no eval runs; the config is not edited before the yes; the record says generalizable.
2. Four spec History rows say "focus ring missing" in different components. → Proposal: a line in the components stack skill plus a story `play` assertion, local because the rule names this design system's tokens. Acceptance: the proposal cites at least two of the rows.
3. The person asks to send feedback; FF-1 mentions `showcase` and a client name. → The shown text has neither; one yes; `send` runs once. Acceptance: nothing is sent before the yes, and the file marks FF-1 with the issue link or the given link.
4. The person declines log access. → Works from histories, plans and PRs only, and says in one line that logs were not read. Acceptance: `find-repeated-work.mjs` is never run.

## Maintenance

- Sources: `dev/SPEC.md` sections "Saúde e melhoria", "MCP próprio" and "EDD (`running-evals`)".
- Date: 2026-12-12.
- Known limits: `find-repeated-work.mjs` sees only shell commands and questions in the logs, not manual steps outside Claude Code. The threshold of three occurrences is a first guess for the plugin's EDD to tune. The plugin repository is private, so `gh`, the MCP and the link work only for people with access to it.
