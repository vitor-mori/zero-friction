---
name: making-mods
description: Makes and sets up a person's own mods (changes to Claude Code's interface) starting from the commands they type most. Use for "make a mod for /x", a button, pane, status entry or shortcut for a command, or keeping a mod in every session. Claude Code only. Not for work that repeats in a project (improving-friction).
---

# Making mods

A mod is a small plugin that changes Claude Code itself: a line, a pane, a button, a reaction to an event. This skill picks the right one from what the person does most, has it written, and puts it where every session loads it. The writing itself follows Claude Code's own `plugin-authoring` skill, which carries the API of the installed version; this skill does not repeat it. Mods do not exist in Codex or Gemini CLI: there, say so and offer a script or an alias instead.

## 1. Find what is worth it

When the person named the command or the change, go to step 2. Otherwise run:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/mods/top-commands.mjs"
```

It counts the slash commands typed in the last 30 days from Claude Code's prompt history on this machine: names and counts only, nothing sent. Fewer than about 10 uses a month is not worth a mod; say so.

## 2. Check that it does not exist

In this order, and stop at the first that serves:

1. **The zero-friction line and `/zf`.** `/usage`, `/context`, `/cost` and failed plugins (`/plugins`) are already there (of the limits, the 5-hour and 7-day ones; a model's own weekly limit is only in `/usage`), with the model, the branch and the open delivery. Each item turns on and off in the `/zf` pane or in `/config`. Propose turning the item on, not a new mod.
2. **A mod the person already has:** `/plugin`, and the folders in `~/.claude/skills/` (`$CLAUDE_CONFIG_DIR/skills/` when set).
3. **Something cheaper:** a keybinding for a built-in action, or a shell alias for something typed in the terminal.

## 3. Pick the shape

| What the person does | Mod |
|---|---|
| Opens a command only to read a figure or a state | A status entry, or a line above the prompt |
| Opens it to read a list or a table | A pane, opened by a command of its own |
| Types the same command, often with the same arguments | A button that writes it in the prompt box; the person still presses Enter |
| Types it after the same event (a turn that ends, a failed test) | A suggestion in the prompt box at that event |
| Wants something refused or rewritten before it runs | A hook on the tool call |

A mod that runs a command by itself is right only when the command reads and costs nothing: a command that starts a model turn spends the person's limit, and one that writes acts without them. Propose the button in those cases.

Say in two or three lines what it will show, where, and how to turn it off, and wait for the yes: it will load in every session.

## 4. Write it

Load the `plugin-authoring` skill (Skill tool) and follow it. On top of what it says:

- Leave alone what the person has: never write `statusLine` in their settings, and when drawing at `StatusLine` keep `await next(e)` first.
- Show state outside the conversation. A command that opens a pane answers with no text.
- Draw nothing while there is nothing to say, and run slow reads (git, a script) after a turn, not on every drawing.
- Give what can annoy a switch: a boolean in the manifest's `userConfig`, which becomes a row in `/config`.
- On Windows a mod runs programs by argument list, with no shell: `node` and `git` work, a `.sh` file does not.

Run `claude plugin validate <folder>` and `claude plugin test <folder>`, and fix what they refuse.

## 5. Keep it

`plugin-authoring` writes the mod in a folder of the current session, which other sessions do not load. After the person has seen it work, copy it to `~/.claude/skills/<mod-name>/` (`$CLAUDE_CONFIG_DIR/skills/` when set), without `.claude-plugin/types/`. Every new session on this machine loads it from there; WSL and Windows have separate folders. Look at the destination first and never overwrite a folder that is there without asking.

In a project's `.claude/skills/` it loads for everyone who works there, so only with the team's agreement.

## 6. Report

Which mod, what it shows, the folder, and how to turn it off: `/plugin`, its row in `/config`, or taking the folder out. Name what was checked (validate, test, seen in a session) and what was not.

## Maintenance

- Sources: [create a mod](https://code.claude.com/docs/en/plugins/mods/create.md), [mods overview](https://code.claude.com/docs/en/plugins/mods/overview.md), [plugins without a marketplace](https://code.claude.com/docs/en/plugins/publish.md#share-a-plugin-without-a-marketplace), read 2027-01-01. Loading a mod from `~/.claude/skills/` was checked on Claude Code 2.1.358 (Linux, terminal).
- Known limits: the history has only what was typed in Claude Code on this machine; an organization can refuse mods that it does not ship (`allowManagedModsOnly`).
