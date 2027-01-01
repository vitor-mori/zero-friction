# Tokens

How `setting-up-projects` guides the person through the plugin's options, after the briefing and whenever they ask which token is needed.

The plugin has three options, set in the `/plugin configure zero-friction@<marketplace>` dialog: the git host token, the tracker token and, for Bitbucket or Jira, the Atlassian account email. All three are optional: only a connection that goes through the REST API needs them. A logged-in CLI (`gh`, `glab`) or an MCP server keeps its own login, and the options stay empty.

Guide this in the conversation; the dialog alone gives the person no idea what to fill. After the briefing (and whenever the person asks which token is needed), run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/token-guide.mjs"`. It reads the config (or takes `--git-host`, `--git-connection`, `--tracker`, `--tracker-connection` before the config exists) and says, per connection, whether a token is needed, which kind, where to create it, the minimum permissions, and whether it is already set. Exit 1 means a needed one is missing. Then tell the person, in their language:

1. whether anything is needed; when nothing is, say the options stay empty and why (the CLI or MCP login);
2. for each needed token: which one, the page to create it, the permissions to tick, and an expiry date to choose;
3. to paste the value only in the `/plugin configure` dialog (the value goes to the system credential store), never in the chat or a file, because the chat is kept and a file can be committed;
4. that the values reach the plugin's REST scripts at the next session start or `/clear`, read from a file only the person can read (`ZF_OPTIONS_FILE`); they are exported to the shell as `ZF_GIT_HOST_TOKEN`, `ZF_TRACKER_TOKEN` and `ZF_API_USER` only when that connection is the REST API, and never reach checks, installs or dev servers the plugin starts.

If the person pastes a token in the chat anyway, do not use or repeat it: say it is now in the conversation history and recommend revoking it and creating a new one for the dialog. Never print a token, and never put one in the config, a command line or a file.
