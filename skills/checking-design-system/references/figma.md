# Figma as the design system source

Used for a `designSystem.sources` entry with `kind: "figma"`, usually with role `design-reference`. The entry's `url` holds the Figma file URL; if it is empty, ask the person for it once and suggest saving it in that entry.

## Access

Read Figma through the Figma MCP server: the remote server at `https://mcp.figma.com/mcp`, or the desktop app's Dev Mode server at `http://127.0.0.1:3845/mcp`. Tool names change between versions, so list the server's tools first and pick by purpose. As of December 2026 the relevant ones are:

| Purpose | Tool (check the server's list) |
|---|---|
| Structure of a frame or page (layers, components, variants) | `get_metadata` |
| Code-oriented description of a selection | `get_design_context` (older servers: `get_code`) |
| Variables and styles used (colors, type, spacing) | `get_variable_defs` |
| Image of a frame, to compare with a story screenshot | `get_screenshot` |
| Code Connect mapping (Figma component → code component) | `get_code_connect_map` |
| Find a component, variable or style across the team's libraries (remote server only) | `search_design_system` |
| Libraries the file uses (remote server only) | `get_libraries` |

Without the MCP, the Figma REST API works with a personal token the person keeps in an environment variable on their machine (for example `FIGMA_TOKEN`), never in the repository or the chat.

## What to read

1. **Components and variants:** the component set's name and its variant properties with allowed values. Compare with the spec's "Public API".
2. **Mapping:** with Code Connect, the map says which code component each Figma component is; without it, match by name and say in the finding that the match was by name.
3. **Tokens:** variables (and their modes, such as light and dark) used by the component. Export them as a flat `name → value` JSON and pass it to `compare-tokens.mjs --tokens <file>` when no source has `kind: "tokens"`.
4. **Frames for the screen check:** the frame that shows the complete example of the component, captured with the screenshot tool at the same width as the story.

## Pitfalls

- A frame can use a detached instance or a local override; check that a value comes from a variable before calling the code wrong.
- Variable names often use `/` (`color/primary/500`) while CSS uses `-`; normalize both sides the same way before comparing.
- Large files make `get_design_context` answers long; select the single component node, not the page.

## Maintenance

- Source: [Figma MCP tools and prompts](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts), read 2026-12-23: server URLs and the tool list above, `search_design_system` and `get_libraries` on the remote server only.
