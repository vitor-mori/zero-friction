---
name: checking-ui
description: Checks a UI change on screen with screenshots, console errors and accessibility results. Use when a change alters what users see beyond one token value, a new story or route needs a look, or the person asks to "see it", "check the screen", "take a screenshot" or "check accessibility". Only with `ui.storybookUrl` or `ui.playgrounds` in .zero-friction/config.json. Not for the design source (checking-design-system), proof (capturing-evidence), stories (writing-stories), or logic-only changes.
---

# Checking UI

A script does the looking; you decide where to look and read what it returns (base rule 6). The script is cheap and repeatable, so it always runs first; browser tools come in only for what it cannot see.

## When it runs

| Change | Scripted check | Person validates |
|---|---|---|
| One token value (e.g. the button's default color) | no: the story already shows it | yes, from the story link in your final line |
| New look, new variant, layout change | yes | yes |
| New component or changed public API | yes, on the complete story | yes |
| Shell, routing, micro-frontends, custom elements | yes, in a playground | yes |
| Logic only | no | no |

The project has UI when `ui.storybookUrl` or `ui.playgrounds` is filled (`node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get ui`). With neither, stop here: nothing in this skill applies.

## 1. Pick the place

- **Story:** a component on its own. The base URL is `ui.storybookUrl`.
- **Playground:** what only shows up in a running app (shell, navigation between routes, micro-frontends, custom elements). `ui.playgrounds` lists each playground and what it covers; pick the one whose coverage names the changed area. The proof there is an e2e test plus the link to the screen.
- **Both:** when a component change also changes how the app hosts it.

In a worktree, several story servers and apps may run at once. `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ports.mjs" --json` prints this worktree's ports, one per service in `worktree.ports`, and `urls`: Storybook and every playground with this slot's port filled in, so the screenshot shows this branch and not another one. The main checkout is slot 0. The scripts take `--playground <name>` in place of `--url`, and fill `{port:<service>}` in any URL they are given.

Start the servers with `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" [name...] --json`: the playgrounds and Storybook named (all by default) on this slot's ports, after the services they need (`ui.services`, such as an API with its profile), each in the background with its log, waited for until it answers. Run it with the Bash timeout at 600000 ms, or in the background. A server already up is used as it is. It returns within `--timeout` (100 s by default); exit 3 lists the servers still coming up as `starting`, left running: call it again, or `serve.mjs status`, until they answer. Exit 1 names the one that did not come up with the end of its log; when the config has no start for it, find the project's command (`package.json` scripts, the Nx target, the stack skill) and add it to the config (`setting-up-projects`, config reference), rather than starting it by hand. `serve.mjs status` says which answer; `serve.mjs stop <name>` stops only what it started.

A server left running for the person (a playground they are trying, an API with keys they typed in) is theirs: never stop or restart it, which loses what they typed. A test run starts its own servers on the slot's `testPorts` (`ports.mjs --json`), passed through the environment variables the project's e2e config reads; when it cannot be pointed at other ports, ask before taking the person's. When a project's e2e takes the dev ports anyway and stops the servers when it ends, run `serve.mjs` again right after the run, so the person still finds them running. Run the e2e tests again on the final state of the change before calling it done.

## 2. Capture

For each width in `ui.viewports`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/capture.mjs" --story <story-id> --width <width> --out <tmp>/<story-id>-<width>.png
node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/capture.mjs" --playground <name> --width <width> --out <tmp>/<name>-<width>.png
```

- `<story-id>` is the workshop's id (in Storybook, e.g. `components-button--complete`). Find it in `<storybookUrl>/index.json` or from the story file's title and export name.
- Write screenshots to an untracked temporary folder. They become evidence only through `capturing-evidence` (or `capture.mjs --id <delivery-id>`, which writes into the delivery's evidence folder).
- Exit code 3 means Playwright is not installed. Say so in one line and offer to add it as a dev dependency; ask first, because it changes the project's package files.
- Any other non-zero exit: read the message; it usually names a wrong id or a server that is not up.

Then read each screenshot (the Read tool shows images) against what the change should do, and read the console errors the script printed. A new console error is a finding even when the screen looks right.

Read the layout too, by the screen rules in `composing-screens` when the project has it: spacing that grows with the level of grouping (a subgroup never wider apart than its group), a container whose padding differs from the gap between its rows, edges that could line up and do not, space filled only to fill it, a header or row that changes size when a control appears (capture the state with the control shown too), a second scroll area inside the content, and anything that scrolls sideways. Each is a finding with the two values that differ.

## 3. Accessibility

Run the project's accessibility check for the touched stories (in Storybook, the a11y addon inside the story test, through `commands.affectedTests`). A violation that the change introduced is a finding to fix; silencing the rule is not a fix, because base rule 2 never trades accessibility for fewer lines.

When the project has no accessibility check, or the change touched colors: `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/contrast.mjs" <fg> <bg>` gives the WCAG ratio of each text/background pair (or `--pairs file.json --css <tokens.css>` for several, resolving `var(--x)`), and `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/a11y-scan.mjs" --story <id>` runs axe-core on the screen through the project's Playwright. The scan exits 3 when axe-core or a browser is missing: report that and suggest the dependency with its cost; do not install it. Automated checks find only part of the problems, so when the project has the `making-uis-accessible` skill, follow its keyboard walk for the touched component.

## 4. When the script is not enough

| Tool | Use it for | Why |
|---|---|---|
| Chrome DevTools MCP | network, console with stack traces, performance, Lighthouse, applied CSS | isolated Chrome with a clean state each time |
| Claude in Chrome | flows that need the person's login, recording a GIF | uses the real session; less repeatable |

Use them only when installed; if one would settle the question and is missing, suggest it with its cost instead of installing it. Lighthouse and network budgets apply only when `ui.budgets` sets limits (`lighthouse.performance`, `accessibility`, `bestPractices`, `seo` as lowest scores 0 to 100; `network.maxTransferKb`, `maxRequests`): report each limit missed with its number, and nothing when they are empty.

## 5. Report

Report only what differs from the expected result or fails, each with the screenshot path and width. End with the direct link to the story or playground screen so the person can validate, served by the servers you started with `serve.mjs` and left running for them (never the commands to start them). When everything matches, the link line is the whole report (base rule 7).

## How to verify

- Every "looks right" names the screenshot file and width it came from.
- The console list was read, not assumed empty.
- The link opens the exact story or route that changed, on this worktree's port.

## Examples

1. **New `danger` variant on the button (medium).** Capture `components-button--complete` at each width in `ui.viewports`, read them, run the a11y check. Acceptance: one screenshot per configured width was read, console errors reported only if any, the final line is the story link.
2. **Button default color token changed (small).** Acceptance: `capture.mjs` does not run; the final line gives the story link for the person to look.
3. **New route in the app shell.** Acceptance: the playground covering the shell is used, an e2e test proves the navigation, and the report links to the route, not to a story.

## Maintenance

- Sources: plugin spec, sections "Validação visual e playgrounds" and "Testes"; [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp); [Claude in Chrome](https://code.claude.com/docs/en/chrome).
- Written 2026-12-12. 2026-12-28: servers through `serve.mjs`, and started again after an e2e run that took the dev ports, after a session stopped the playground and its API for the e2e run and sent the person the commands to start them; `serve.mjs` returns within the Bash tool's limit and is called again for servers still starting.
- Known limits: `capture.mjs` needs a running server and Playwright; checks through Claude in Chrome depend on the person's session and cannot be repeated exactly; if the servers `serve.mjs` started die when the command ends (a sandboxed shell; `serve.mjs status` says their process ended), run `serve.mjs` in the background or outside the sandbox.
