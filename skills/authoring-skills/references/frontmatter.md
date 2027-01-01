# Frontmatter fields

What Claude Code reads in a skill's and an agent's frontmatter, read in its docs on 2027-01-01, and when this plugin uses each. Other agents (Codex, Gemini CLI) read `name` and `description`, and the Agent Skills standard also `license`, `compatibility`, `metadata` and `allowed-tools`; hosts ignore the rest or vary, so a field below changes only how Claude Code runs the skill.

## Contents

- [Skills](#skills)
- [Agents](#agents)
- [What the plugin uses](#what-the-plugin-uses)

## Skills

| Field | Effect | Use it |
|---|---|---|
| `name`, `description` | The listing entry; the description decides when the skill loads (with `when_to_use`, cut at 1,536 characters) | Always |
| `paths` | Globs relative to the working directory; the skill is hidden from the listing until a matching file is read or edited in the session | A skill bound to file types (a stack skill). Not for a concern a request names before any file is open (security, cost) |
| `allowed-tools` | Tools used without asking while the skill runs, until the person's next message; Bash rules can use `${CLAUDE_PLUGIN_ROOT}` in a plugin skill and `${CLAUDE_SKILL_DIR}` anywhere | Read-only commands the skill always runs; never a command that writes, installs or pushes |
| `disallowed-tools` | Tools denied while the skill is active | A skill that must not edit (a review checklist) |
| `effort` | Effort for the rest of the turn, over the session's level | Only with `context: fork`, where it sets the fork's effort alone |
| `model` | The model for the turn when the person runs `/name`; when Claude loads the skill the session keeps its model | Rarely; a skill that is mostly run by hand for a narrow job |
| `context: fork`, `agent`, `background` | Run the skill in a subagent (Explore, general-purpose or a named one) and return its result | A skill whose reading would fill the main context and whose result is short |
| `disable-model-invocation` | Only `/name` runs it | A skill with side effects the person should start |
| `user-invocable: false` | Hidden from the `/` menu | Background knowledge nobody runs by hand |
| `argument-hint`, `arguments` | Autocomplete and `$name` substitution for `/name args` | Skills run by hand with arguments |
| `hooks` | Hooks while the skill is active | A guarantee tied to one skill (prefer the plugin's hooks) |
| `shell` | Shell for `` !`cmd` `` blocks | Windows-only commands |

## Agents

| Field | Effect | Use it |
|---|---|---|
| `tools`, `disallowedTools` | The agent's tools | Always the smallest set |
| `model` | `sonnet`, `opus`, `haiku`, `fable`, a full id or `inherit` (default: the caller's model); a caller's per-call model wins, and `CLAUDE_CODE_SUBAGENT_MODEL` with `..._FORCE=1` overrides all | When the task needs less than the session (research, summarizing) |
| `effort` | `low` to `max`, as the model allows; `CLAUDE_CODE_EFFORT_LEVEL` wins | With `model`, for the same reason |
| `maxTurns` | Stops the agent after that many turns, marking the output partial | An agent that loops on searches or retries |
| `omitClaudeMd` | Leaves the project's CLAUDE.md files out of its context | An agent that gets its facts in the prompt and gains nothing from the project's instructions |
| `skills` | Skills preloaded at start | An agent that always needs one fixed skill |
| `memory` | A memory folder kept across runs (`user`, `project`, `local`) | Not in this plugin: notes belong in the project's files, which every agent reads |
| `isolation: worktree` | Runs in its own git worktree | An agent that edits in parallel with others |
| `color` | Its color in the interface | Agents people watch run |
| `background` | Always in the background | Long work nobody waits on |
| `hooks`, `mcpServers`, `permissionMode`, `initialPrompt` | Ignored for agents that come from a plugin | Only in a project's `.claude/agents/` |

## What the plugin uses

- `researcher`: `model: sonnet`, `effort: medium`, `maxTurns: 30`, `omitClaudeMd: true`, because reading and summarizing pages needs less than the session and fetches many pages; a caller passes `model: opus` for a hard comparison.
- `implementer` and `reviewer`: no `model` or `effort`, so they follow the person's session; each has a `color`.
- Installed stack packs: `paths` from the pack's globs and detection files. Domain packs: no `paths`.
- Plugin skills: `name` and `description`, plus `allowed-tools` for the read-only scripts of `setting-up-projects` and `checking-health`.

The decision and its alternatives are recorded in the plugin's `dev/adr/0001-frontmatter-fields.md`.
