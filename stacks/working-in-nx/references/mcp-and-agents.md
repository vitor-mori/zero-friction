# Nx MCP server and agent config

Read by `working-in-nx` when the workspace adds the Nx MCP server or runs `nx configure-ai-agents`. Facts from Nx 24.2.1 (2026-12-23); the installed version decides.

## Which way to add it

Nx ships an MCP server. Which way to add it depends on the Nx version:

- **Nx 24.2 or newer:** prefer the Nx Claude Code plugin that `configure-ai-agents` turns on (below). The plugin bundles the MCP server, so adding `claude mcp add nx-mcp` as well runs it twice.
- **Nx 21.4 to 24.1:** `claude mcp add nx-mcp npx nx mcp`. Older workspaces use `npx nx-mcp@latest`.

 By default (`--minimal`) it exposes `nx_docs`, running-task details and output, `nx_visualize_graph` (needs an IDE with Nx Console), and Nx Cloud tools (`ci_information`, `ci_task_output`, `update_self_healing_fix`) that need a connected workspace. `--no-minimal` adds workspace, project and generator tools; Nx moved most of those into agent skills in 2026. The server itself is free; the Nx Cloud tools need an Nx Cloud plan.

`npx nx configure-ai-agents --agents claude --no-interactive` (check what is out of date with `--check=all`). What it writes changed in 24.1 and 24.2:

- Since 24.1 it no longer writes the Nx guidelines block into agent files. The migration `24-1-0-remove-nx-rules-from-agent-files` removes that block from `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`.
- Since 24.2.0 (migration `24-2-0-update-ai-agents-to-plugins`) it adds the `nx-plugins` marketplace (`nrwl/nx-ai-agents-config`, by URL `https://raw.githubusercontent.com/nrwl/nx-ai-agents-config/main/plugins/.claude-plugin/marketplace.json`) and enables `nx@nx-plugins` in `.claude/settings.json` `enabledPlugins`, plus `nx-cloud@nx-plugins` when the workspace is connected to Nx Cloud. It turns off the old `nx@nx-claude-plugins` and installs the plugins for the user.
- It adds the sandbox socket roots `/tmp/.nx` and `~/.nx`, and adds `.nx/polygraph`, `.claude/worktrees` and `.claude/settings.local.json` to `.gitignore`. The `.claude/worktrees` line is harmless here and even helps: when this plugin's `worktree.dir` is inside `.claude/worktrees`, those worktrees stay out of git status.
- Only `claude`, `codex` and `opencode` are configured; `cursor`, `copilot` and `gemini` only get a warning.

It touches `.claude/settings.json` and `.gitignore`, which setup also manages, so propose it as an option and review its diff before keeping it.
