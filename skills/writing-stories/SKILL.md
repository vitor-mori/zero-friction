---
name: writing-stories
description: Writes or updates stories for UI components in the project's component workshop (Storybook or a similar tool), with few stories that prove a lot. A guide page comes first, then one complete story whose play function tests the flow in steps, state stories only where the look changes, and viewport stories only where behavior changes with width. Use when a component is new, gets a new variant, or its public API changes, or when the person asks for "a story", "stories", "a Storybook page" or "a guide page". Only for projects whose config has `ui.storybookUrl` filled or another workshop recorded by setup. Not for running the visual check (checking-ui), unit or e2e tests outside stories, or changes that touch only logic or only a token value.
---

# Writing stories

Each story costs build time, test time and reading time. The goal is the smallest set that shows how to use the component and proves its behavior. Examples below use Storybook syntax because it is the common case; follow the project's workshop and stack skill when they differ.

## When

| Change | Stories |
|---|---|
| New component | guide page + complete story (+ state or viewport stories if they qualify) |
| New variant or changed public API | update the complete story and the guide; add a state story only if the variant looks different |
| Look changed beyond a token | update the story that shows it |
| Token value only, logic only | none |

## 1. Find what exists

Look for the component's stories file next to it or in the workshop folder. Edit it instead of adding a second file. Read the component's spec ("Behavior", "Public API", "DS divergences") so the stories match the documented behavior and names.

## 2. Guide page first

The first page of each component (or package with no screen) is a guide: how to use it, built from the package's usage skill when the component's project is a library (`project.type` from `config.mjs for <file>`), so one Markdown file serves the consumers and the workshop. In Storybook that is a docs page placed first through `parameters.options.storySort` in `.storybook/preview.*`. The guide also shows the spec's "DS divergences" table, so readers see what differs from the design on purpose.

If the usage skill does not exist yet, write the guide in the stories file and tell `authoring-skills` the usage text is missing. A guide for something with no usage text of its own (a package's services, tokens, utilities) is built from the files that already say it (the spec, the usage skill), imported or linked rather than copied, so one text changes in one place.

## 3. One complete story

One story with everything switched on: the realistic example. Its play function tests the public flow in steps.

Story format (this skill owns the rule): on Storybook 11, new story files use CSF 4, the factory chain `definePreview` in `.storybook/preview.*`, then `preview.meta()` and `meta.story()`, so args are typed against the component. A project whose story files already use CSF 3 keeps CSF 3 until the team moves them all; a mix in one library makes every reader learn both. `play({ canvas, userEvent, step })` is the same in both.

```ts
// CSF 4 (Storybook 11, new files)
import preview from '../../.storybook/preview';
import { Select } from './select';

const meta = preview.meta({ component: Select });

export const Complete = meta.story({
  args: { /* every relevant input set */ },
  play: async ({ canvas, userEvent, step }) => {
    await step('opens the list', async () => { /* ... */ });
    await step('selects an option', async () => { /* ... */ });
    await step('shows the selection', async () => { /* expect(...) */ });
  },
});
```

```ts
// CSF 3 (files that already use it)
export const Complete: Story = {
  args: { /* every relevant input set */ },
  play: async ({ canvas, userEvent, step }) => { /* the same steps */ },
};
```

The path to `.storybook/preview` follows the project's layout; in an Nx library it is the library's own `.storybook` folder. Storybook 11's `Complete.test('...', ...)` is experimental (behind the `experimentalTestSyntax` flag): use it only when the project turned that flag on.

This replaces a story per variant: one flow tested in steps proves more than many static pictures. New component behavior is tested here, through the public contract, rather than in a separate unit test of internals.

One story file sits beside the component, the component's own. When a component needs more (examples by category, more state stories), they go to a `stories/` folder inside the component's folder, with one subfolder per category (`stories/states/`, `stories/composition/`), never as more files beside the component; `checks/new-units.mjs` names a second story file beside it.

Each story targets one component: the one its file is named for. Other components appear only as the context it needs. A second behavior of the same component is another step or another play test in that story, or a state story when the look differs, never a copy of the story with one arg changed. A story that shows nothing the complete story and the guide do not already show is deleted.

## 4. State stories only when the look changes

Add a state story (error, disabled, loading) only when that state looks different. Combine several changed inputs into one story when they can show together, instead of one story per input. Variants that differ only in color or a token value (tones, sizes) are not stories: the guide page shows them through the controls.

## 5. Viewport stories only when behavior changes with width

If the component changes behavior at a width (a table turns into cards), add one story with the viewport set, for example `globals: { viewport: { value: 'mobile1' } }`. Width changes that only reflow text need no story.

## 6. Design system examples

When `designSystem.sources` has a `design-reference` entry (`node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get designSystem.sources`), use its examples of behavior (Figma prototypes, artifact examples) as the base for the complete story's args and steps, so the story and the design describe the same thing.

## 7. Run

Run the story tests for the touched files with the `commands.affectedTests` that `config.mjs for <file>` prints (in Storybook, story tests run through the Vitest addon). Fix failures; do not mark a story to skip tests.

## How to verify

- Each new story has a reason from the table above; no story duplicates another's visual.
- The complete story's play function passes and uses `step()` for each part of the flow.
- The guide is the first entry for the component in the workshop's sidebar.

## Examples

1. **New select component.** Acceptance: a guide page, one `Complete` story whose play opens, selects and clears in steps, one `Error` state story; no story per size or color.
2. **Button default color changed.** Acceptance: no story added or edited.
3. **Data table that turns into cards below 600 px.** Acceptance: one viewport story added next to the complete story, with the viewport set in `globals`.

## Maintenance

- Sources: plugin spec, section "Stories"; [Storybook naming and hierarchy](https://storybook.js.org/docs/writing-stories/naming-components-and-hierarchy); [Storybook Vitest addon](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon); [Storybook CSF 4 API](https://storybook.js.org/docs/api/csf/csf-next) (read 2026-12-27); [Storybook 11 announcement](https://storybook.js.org/blog/storybook-11/) (CSF 4 with `preview.meta()` and `meta.story()` in the Storybook 11 docs, checked 2026-12-23).
- Written 2026-12-12; Storybook syntax re-checked 2026-12-23 against Storybook 11.1.
- Known limits: the CSF 4 example follows the Storybook 11.1 CSF page (read 2026-12-27); CSF 3 (`play` receives `canvas` and `userEvent`; viewport in `globals`) runs on Storybook 9 to 11; older Storybook versions use `within(canvasElement)` and `parameters.viewport`. Storybook's own `write-stories` and `test-stories` skills overlap with this one when installed; this skill still decides which stories to write (`using-component-workshops`). Other workshops need the equivalent from the stack skill.
