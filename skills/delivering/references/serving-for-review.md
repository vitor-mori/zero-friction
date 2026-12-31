# Serving the change for review

The detail of `delivering` step 6: starting the servers the person needs to try a visible change before the OK.

Start them right before the OK message with `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" --json`: the playgrounds and Storybook on this checkout's ports, and the services they need, such as the API with its profile; a server already up is kept as it is.

- Run it with the Bash timeout at 600000 ms, or in the background, and again after any test run that took the dev ports, since that run may have stopped them.
- Exit 0: each one answers. Hand over its URLs in the OK message, with the plan's "Manual test" list.
- Exit 3: time ran out with some still `starting` (left running). Call it again, or `serve.mjs status`, until they answer.
- Exit 1: fix what its log tail shows and run it again; name a server that still does not come up, with its log path.

Never send the person the commands to start them: leaving them running is your step.

When the person asks to see the page, open it with `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/open-page.mjs" <url>`: their own default browser (Windows' from WSL), one tab. Close any browser you tested in (Playwright, an app's built-in browser pane) before it, and never open the page there for them as well: a second window pops up over theirs and the tab in their browser goes unseen. Say in the report which browser it opened in (the script's `browser`).

## Example

A change to a select's dropdown, with Storybook on port 6106 in this worktree. → `serve.mjs --json` exits 3 with Storybook `starting`; `serve.mjs status` a minute later shows it answering, and the OK message carries its URL and the manual test lines. Acceptance: no start command in the message, and the URL answers when the person opens it.
