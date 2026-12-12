---
name: capturing-evidence
description: Collects proof that a delivery works. Takes before and after screenshots of the story or playground when the look changes, and a short video when a flow matters, with the steps taken from the story's play function or the e2e test. Saves them with evidence/collect.mjs, then attaches them to the tracker issue or PR after the person's yes, or keeps them in the local evidence folder that the PR points to. Use when a delivery with a visible change is about to be delivered, or when the person asks for "evidence", "prints", "screenshots for the PR" or "a video of the flow". Only for projects whose config has `ui.storybookUrl` or `ui.playgrounds` filled. Not for checking whether the screen is right (checking-ui), comparing with the design (checking-design-system), or logic-only changes, where the test results are the proof.
---

# Capturing evidence

Evidence lets a reviewer see the change without running it. It costs time to make and space to keep, so it is collected only when there is something to see.

## When

| Change | Evidence |
|---|---|
| Look changed (variant, layout, default visual) | before and after screenshots at each width in `ui.viewports` |
| A flow changed (steps, navigation, form behavior) | a short video of the flow, plus an after screenshot |
| Logic only | none: the test run is the proof |

Projects without `ui.storybookUrl` or `ui.playgrounds` never use this skill.

## 1. Screenshots

Use the same script as `checking-ui`:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/capture.mjs" --story <story-id> --width <width> --out <tmp>/after-<story-id>-<width>.png
```

- **After:** from the worktree that holds the change, on its own port (`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ports.mjs" --json`).
- **Before:** from the base branch. The main checkout (slot 0) usually runs it; otherwise start the story server on the base branch in a temporary worktree. Use the same story id and width, so the two images compare one to one.
- Screenshots that `checking-ui` already took for this delivery can be reused if the code has not changed since.

## 2. Video

Record only the flow that changed, short enough to watch in under 30 seconds.

- The steps come from the story's play function (its `step()` calls) or from the e2e test for the playground; do not invent a separate script, because the proof should be the same steps the test checks.
- Record with the test runner's own video option (for example Playwright's `video` setting for that one test) and keep the file it writes.
- If the project already has a conversion tool (such as ffmpeg) and the tracker limits file size, convert to a smaller format; otherwise keep the original.

## 3. Collect

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/collect.mjs" <delivery-id> <file...> --note "<what this shows>"
```

It copies the files into `<paths.evidence>/<delivery-id>/` (default `.zero-friction/evidence/<id>/`) and updates that folder's `index.md`. Write the note for people, in the `languages.specs` language: what the image shows and what to look at ("After: the error text now sits below the field at 375 px").

## 4. Share

- **Tracker or git host connected** (`tracker.kind` or `gitHost.kind` not `none`): attaching files to the issue or PR is visible to other people, so list the files and where they would go and wait for the person's yes. Then attach them with the configured connection.
- **No connection:** the evidence stays in the local folder and the PR description points to it. If that folder is ignored by git, reviewers on other machines cannot open it; say so in one line and offer to attach the images to the PR directly.

## How to verify

- Before and after images exist for the same story id and widths.
- `index.md` in the evidence folder lists every file with its note.
- Anything attached to an issue or PR was attached after an explicit yes, and the link to it works.

## Examples

1. **Text field error message moves below the field.** Acceptance: before and after screenshots at every configured width, collected with notes; attaching to the PR waits for the yes.
2. **New checkout step in a playground.** Acceptance: a video recorded from the e2e test's steps, under 30 seconds, plus one after screenshot; no hand-written click script.
3. **Rounding fix in a price calculation.** Acceptance: no screenshots or video; the delivery points to the test that reproduces the bug.

## Maintenance

- Sources: plugin spec, section "Evidências"; table "Cada etapa só roda quando".
- Written 2026-12-12.
- Known limits: videos depend on the test runner's recording support; an ignored evidence folder is not visible to reviewers; attachment size limits vary by tracker and git host.
