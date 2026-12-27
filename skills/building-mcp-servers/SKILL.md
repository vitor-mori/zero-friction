---
name: building-mcp-servers
description: Builds or extends an MCP server in four phases (research and plan, implement, test with the MCP Inspector, evaluate). Pins the MCP specification 2026-07-28 with no session state and the TypeScript SDK v2 (@modelcontextprotocol/server); stdio for local servers, HTTP for remote ones; few grouped tools with prefixed names, lean answers with a detailed option, and errors that say how to fix them. Use when the person asks to create, extend, test or review an MCP server, its tools or resources, or asks whether something should be an MCP at all. Not for using an existing MCP in a session, writing skills or agents (authoring-skills), or only measuring an existing server's answers (running-evals).
---

# Building MCP servers

An MCP server gives models operations with defined input and output. It is worth its upkeep only when a skill, hook or script would not do, so the first question is whether to build one at all.

## 0. Should this be an MCP?

| Piece | Holds |
|---|---|
| Skill | judgment and a sequence of steps |
| Hook | a guarantee that has to hold every time |
| Script | a step with clear input and output, run by one client |
| MCP server | an operation with defined input and output that several clients use, or that needs a running process (an index, a live document) |

If a script or skill covers it, say so and stop. An MCP server for a library's usage or migration ships with that library, not with zero-friction.

## 1. Research and plan

- Read the [specification changelog](https://modelcontextprotocol.io/specification/latest/changelog) for 2026-07-28 and the SDK's README; both moved recently, so confirm details there rather than from memory. In short (checked 2026-12-23): the protocol is stateless, with no `initialize` handshake; a server must answer `server/discover` (supported versions, capabilities, identity); every request carries its protocol version and client capabilities in `_meta` (`io.modelcontextprotocol/protocolVersion`, `io.modelcontextprotocol/clientCapabilities`), and a version the server does not speak gets `UnsupportedProtocolVersion` (-32022) with the supported list. Use the `researcher` agent so the pages stay out of the main context.
- Write down 10 or more real tasks the server must handle, each with its expected answer written next to it (a value, a file, a count: something a grader can check, not "behaves well"), and show all of them in the plan (not a few examples and "about ten"). The plan also names the later phases by name: testing with the MCP Inspector, then the evaluation with and without the server. They become the eval cases in phase 4.
- Design the tools from those tasks (rules below) and decide the transport: **stdio** for a local server, **Streamable HTTP** for a remote one.
- Medium or large work goes through `handling-requests` like any other delivery; the tool list belongs in the subject's spec.

## 2. Implement

- Use the TypeScript SDK v2 (`@modelcontextprotocol/server`, 2.6.0 on 2026-12-17, which implements the 2026-07-28 specification), and name that package in the plan. It replaces the v1 package `@modelcontextprotocol/sdk` (last 1.32.3); a server still on v1 speaks the old handshake, so moving it is a migration, not a version bump. Check the current version on the registry before adding it. Writing the protocol by hand is fine for a throwaway test; a published server uses the SDK so protocol changes arrive with an upgrade.
- No session state in the protocol layer: each request carries what it needs (for example a document id), and anything that must persist lives in the server's own store keyed by that id. This is what the 2026-07-28 specification expects and what lets HTTP servers scale.
- Follow the patterns in [references/patterns.md](references/patterns.md): one core with two transports, readable aliases, tools that execute instead of opine, a closing call that fixes, holds or asks, guides as resources.

**Tool rules** (from Anthropic's guide on writing tools for agents):

- Few tools, grouped by task, not one per endpoint. A model picks better from 5 clear tools than from 30 thin ones.
- Names prefixed by the server and readable: `forms_try_form`, `forms_check_operation`.
- Lean answers by default, with a `detail` option for the full payload; every token the tool returns is read by the model.
- Errors say what was wrong and how to fix it ("field `age` expects a number; got `"12a"`"), so the model can retry alone.
- Validate every input; never return secrets. Credentials come from the environment or the plugin's `userConfig`, not from tool arguments.

## 3. Test with the MCP Inspector

```bash
npx @modelcontextprotocol/inspector <command that starts the server>
npx @modelcontextprotocol/inspector --cli <command> --method tools/list
npx @modelcontextprotocol/inspector --cli <command> --method tools/call --tool-name <name> --tool-arg key=value
```

The CLI mode makes the checks scriptable. Inspector 2.20.0 (2026-12-18) keeps the v1 CLI flags, but the mode flag (`--cli`) must come first, before the server command; it needs Node `^22.23.4 || ^24.22.1 || >=26.12.1`. Check `--help` for the flags of the version you run. Confirm for each tool: the listed schema matches the design, a valid call returns the lean answer, an invalid call returns an error that says how to fix it. Add these as model-free tests in the project's test runner.

## 4. Evaluate

The phase 1 tasks become a suite in `evals/mcp/<server>/` and run with `mcp-eval.mjs` (format and commands in `running-evals`): a plain API loop, a fresh server per run, scripted user turns, and the project's own checker, which executes the result instead of judging it, tested first against a known good and a known bad result.

1. Write the checker and its controls before any model run; `mcp-eval.mjs controls` must pass.
2. Pin the model that will serve the product (the client's model, by exact version). A cheaper model is fine for a first look, not for the decision, because tool descriptions affect models differently.
3. Baseline twice (the noise floor), then one change per round; `compare` gives the paired verdict over all cases.
4. After a server change, `mcp-eval.mjs replay` shows for free which recorded answers the new code changes; a change the model reads (a tool's name, description or answer shape) still needs a model round before it ships.

## How to verify

- The Inspector lists every tool with the expected schema, and scripted calls pass.
- No tool keeps per-session state in memory; restarting the server between two calls does not change the second answer.
- The eval shows accuracy, calls and tokens against the baseline, with the model pinned by exact version.

## Examples

1. **"Make an MCP so other editors can read our specs."** Acceptance: phase 0 checks the plugin spec's criterion (a read-only local stdio server is justified when evals show fewer tokens than file search, or another tool needs the specs); the answer states which applies before any code.
2. **"Add a tool that validates a form definition."** Acceptance: one prefixed tool that runs the validation and returns errors with fixes; Inspector calls cover one valid and one invalid input.
3. **"Our server returns huge JSON."** Acceptance: the default answer is cut to what changed, what is missing and the errors, with a `detail` option; an eval shows fewer tokens with equal accuracy.

## Maintenance

- Sources: plugin spec, sections "MCP" and "MCP próprio"; [Anthropic mcp-builder](https://github.com/anthropics/skills/tree/main/skills/mcp-builder); [MCP specification changelog](https://modelcontextprotocol.io/specification/latest/changelog); [Writing tools for agents](https://anthropic.com/engineering/writing-tools-for-agents).
- Written 2026-12-12; evaluation through `mcp-eval.mjs` added 2026-12-22; specification 2026-07-28, SDK 2.6.0 and Inspector 2.20.0 details added 2026-12-23.
- Known limits: the specification, SDK and Inspector details were checked against the live changelog and package registry on 2026-12-23, not by building a server with them; Inspector flags change between versions.
