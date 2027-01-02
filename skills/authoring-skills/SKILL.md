---
name: authoring-skills
description: Writes and reviews Claude Code skills and agent files (plugin, stack and usage skills), checked by lint-skill.mjs. Use to create, edit, shorten or fix a skill, a SKILL.md, an agent or a usage skill, or to fix or rewrite a description that never triggers. Not for measuring behavior or a trigger rate alone (running-evals).
---

# Authoring skills

A skill is instructions another model reads at the moment it needs them. Only its name and description sit in context all the time; the body loads when the skill is used. So the description decides whether it fires, and every line of the body costs tokens each time it does.

Not for building an MCP server (building-mcp-servers) or deciding which piece a repeated task needs (improving-friction).

## Is a skill the right piece?

- **Skill:** judgment and a repeatable sequence of steps.
- **Hook:** something that has to happen every time. An instruction in a skill is a request; a hook is a guarantee.
- **Agent:** a task whose reading would fill the main context (web research, a long review).
- **Script:** a step with clear input and output; the skill decides when to run it (base rule 6).
- **MCP server:** an operation several clients use or that needs a running process (see `building-mcp-servers`).

## Process

1. **Start from real failures.** Read the transcripts, review comments or eval results that show what goes wrong today. A skill written from imagination fixes problems nobody has.
2. **Cases come with the skill.** Every new or changed skill ships with its eval cases, so the next change can be measured. For a project skill, `node "${CLAUDE_PLUGIN_ROOT}/scripts/evals/skill-evals.mjs" init <name>` writes them from the skill's Examples (requests that should load it, with their acceptance as a check) and its "Not for" list (near misses, which you word as real requests), plus one held-out case written without reading the skill; add free checks (`regex`, `file_exists`, `shell`) wherever the acceptance allows. For this plugin's own skills, cases go in `dev/evals/cases/`. In a new skill, write the Examples first: they become the cases.
3. **Baseline.** With `running-evals`, run the current version (or no skill, `--baseline none`) on the cases before changing anything. In this plugin, always. In a project, write the cases; run the baseline and the measure (step 6) only when the person asks, or for an MCP server, because each run costs model calls the project pays for.
4. **Write** following the rules below.
5. **Lint:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/friction/lint-skill.mjs" <skill-folder> [--json]`. It checks length, frontmatter (with unquoted values that strict YAML rejects), the name's format (and suggests a gerund), "Not for", one-level links, tables of contents in long references and all-caps commands. Fix every finding; it checks only what needs no model.
6. **Measure** with `running-evals` against the baseline (`skill-evals.mjs run <name> --model <id> --baseline <ref or none>`, then `compare`), including whether the description fires on the right requests and stays quiet on near misses. Commit the cases with the skill; the rounds stay in the work folder.

## Rules

**Folder and name.** `skills/<name>/SKILL.md`; the name is lowercase letters, digits and hyphens (up to 64 characters) and matches the folder. A gerund (`writing-stories`) is suggested because it names the activity; a noun phrase (`story-writing`) or an imperative (`write-stories`) is also fine, as in Anthropic's best practices. Follow the convention the project already uses; the lint only warns.

**Frontmatter.** `name` and `description`, plus the few Claude Code fields that change how the skill runs, each only where it earns its place ([references/frontmatter.md](references/frontmatter.md) lists every field, its effect and when to use it): `paths` for a skill bound to file types (a stack skill), so it is listed only once such a file is touched; `allowed-tools` for read-only commands the skill always runs; never `effort` or `model` on a skill Claude loads by itself, because effort then holds for the rest of the turn and overrides the person's own level, and `model` applies only to `/name`. An agent may set `model`, `effort` and `maxTurns` when its task is narrower than the session's (web research, summarizing), so the person's choice still governs everything else. The description is third person: what it does, when to use it with the words people actually type, and "Not for ..." naming the near misses and which skill handles them. Aim at 500 characters at most; the lint warns past 600, and 1024 is the hard limit, because the skill listing drops descriptions when it overflows and the long ones lose their trigger words first. Keep the value plain text with no ": " or " #" in it (or quote it): strict YAML readers (Codex, Gemini CLI, Agent Skills tools) reject or misread it, and the lint stops it. Vague descriptions ("helps with docs") never fire at the right time. A change to a plugin skill's description is checked with the routing round in `dev/evals/routing` (`dev/evals/README.md`, "Routing"), the same cases against the listing before and after.

**Body.** Under 500 lines; aim for 60 to 180. Detail goes in `references/*.md`, linked directly from SKILL.md, one level deep, because a model follows one link reliably and loses track after two. A reference over 100 lines starts with a table of contents.

**Tone.** Explain why instead of writing "always", "never" or "must" in capital letters. A cheaper model that fails a rule is fixed with a better example, name or error message, not louder words; whatever is truly critical belongs in a hook or script, and the skill says so.

**Every paragraph earns its tokens.** No introduction, no "this skill will help you", nothing the model already knows. Prefer a concrete example over an abstract rule.

**Claims come with checks.** Each step that claims a result says how to verify it (a command, a file to read, a count).

**Caveats,** in a stack or domain skill: one line per behavior of the technology that works in a demo and fails at scale, in production or for some users, with when it bites and the check that catches it (a command, a test, a lint rule). The implementer reads them before writing and the reviewer checks each diff against them, so a caveat without a check says what to look for in review.

**Examples.** A short section with two or three examples, each an input and the expected behavior as an acceptance criterion an eval can check.

**Maintenance.** End with one Sources line (links, each with its date when the page shows one) and the known limits. The dated history of the skill's own changes stays out of it, because a session loading the skill needs neither: in this plugin it goes to `dev/skill-history/<skill>.md`, in a project to its git history and changelog.

**Commands.** Plugin skills call scripts as `node "${CLAUDE_PLUGIN_ROOT}/scripts/<dir>/<name>.mjs"`. Skills generated in a project use the project's commands as `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` prints them (`commands`), not tool names, so they survive a tool swap.

**Language.** Skills and agents are in English. Text they produce for people follows the base rules' "Language" table (replies in the person's language; specs and History in `languages.specs`; PR, changelog and release summary in `languages.release`); say which key applies where the skill writes such text.

**Agents.** Same rules. Short description, detail in the body, the smallest tool list that does the job, and a fixed report shape at the end (the `report-format` SubagentStop hook rejects zero-friction agent reports with missing sections).

## Usage skills for a library's consumers

When the project the skill documents is a library (`project.type` from `config.mjs for <file>`; a workspace can mix apps and libraries), consumers load usage skills that ship with the package. They follow the process in [references/consumer-skills.md](references/consumer-skills.md): source in `skills/`, mirrors generated by a hook, validators, changelog frozen per version, and one usage file that doubles as the workshop guide page. Writing a usage skill changes no code and no spec (not even the spec's History: the skill describes the package, it is not a change to it), and it carries how to use the package, never why a decision was made (that stays in the spec).

## How to verify

- `lint-skill.mjs` exits 0 for every folder you touched.
- The description, read alone, tells a stranger when to use it and when not to.
- The skill has eval cases (`evals/skills/<name>/cases/` in a project, `dev/evals/cases/` here) with no `<!-- write:` placeholder left.
- `running-evals` shows the new version is not worse than the baseline on the agreed measure, and the trigger cases fire as expected.

## Examples

1. **"Write a skill for our Java test conventions."** Acceptance: a project stack skill named like `testing-java`, description with trigger words and "Not for", commands taken from the config, lint passes, two or three examples with acceptance criteria, and `evals/skills/testing-java/cases/` with the trigger, near-miss and held-out cases written.
2. **"This skill's description never triggers."** Acceptance: trigger and near-miss cases are written first and run against the current description; the rewritten description is kept only if the trigger rate improves without firing on the near misses.
3. **"Add the new `size` input to the button usage skill."** Acceptance: only the usage text changes (no behavior explanation added to it), the guide page reflects it, and the mirrors are regenerated by the hook, not edited by hand.

## Maintenance

- Sources: `dev/SPEC.md` section "Como o plugin escreve skills e agentes"; [Anthropic skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices); [skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator); [auto-skill](https://github.com/stickfigure023/vibe-coding-cn/blob/develop/skills/auto-skill/SKILL.md).
- Known limits: `lint-skill.mjs` checks form, not quality; trigger accuracy depends on the other skills installed, so re-measure when the skill set changes.
