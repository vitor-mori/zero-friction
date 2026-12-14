---
name: capturing-evidence
description: Collects proof that a delivery works. Takes before and after screenshots of the story or playground when the look changes, side by side in one image, and a short video when a flow matters, with the steps taken from the story's play function or the e2e test. Viewports, themes, format, crop, video, where to attach, the note template and what counts as a visual change come from the config's `evidence` settings. Saves into the delivery's evidence folder and writes the note that delivering attaches to the tracker issue or PR. Use when a delivery with a visible change is about to be delivered, or when the person asks for "evidence", "prints", "screenshots for the PR" or "a video of the flow", even when the change may not be visual: this skill decides. Only for projects whose config has `ui.storybookUrl` or `ui.playgrounds` filled. Not for checking whether the screen is right (checking-ui), comparing with the design (checking-design-system), or logic-only changes, where the test results are the proof.
---

# Capturing evidence

Evidence lets a reviewer see the change without running it. It costs time to make and space to keep, so it is collected only when there is something to see, and always the way the project's config says.

## 0. Settings and whether there is anything to show

Read the settings once: `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get evidence` ([references/settings.md](references/settings.md) lists each field and its default). Then:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/visual-changes.mjs" --json
```

Exit 1 (no file matches `evidence.visualChangeGlobs`): no screenshots or video; say the tests are the proof and stop. Exit 0: continue with the files it lists.

| Change | Evidence |
|---|---|
| Look changed (variant, layout, default visual) | before and after screenshots of each affected story |
| A flow changed (steps, navigation, form behavior) | a video of the flow, plus after screenshots |
| Logic only | none: the test run is the proof |

## 1. Screenshots

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/shoot.mjs" --id <delivery-id> --label before --story <story-id> --base <url of the base branch's story server>
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/shoot.mjs" --id <delivery-id> --label after --story <story-id> --note "<what changed, for people>"
```

One file per viewport × theme in the settings, named so before and after pair one to one, cropped to the component (`crop: content`), animations frozen and `mask` selectors painted over, saved straight into the delivery's evidence folder and listed in its `index.md`. Use `--url <page> --name <short name>` for a playground page.

- **After:** from the worktree that holds the change, on its own port (`node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/ports.mjs" --json`).
- **Before:** from the base branch. The main checkout (slot 0) usually runs it; otherwise start the story server on the base branch in a temporary worktree and pass its address in `--base`.
- **Shots taken earlier** (by `checking-ui`, or by the person with the same naming `<before|after>--<story>--<width>--<theme>.png`): collect every one of them with `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/collect.mjs" <delivery-id> <files...> --note "..."` instead of copying by hand, and keep every viewport and theme the settings ask for, even when two images look the same: the same look in both themes is itself what the reviewer checks.
- Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/compose.mjs" --id <delivery-id>`: with `beforeAfter: side-by-side` (default) it puts each pair in one labelled image; with `separate` it does nothing.

## 2. Video

Only when a flow changed and `evidence.video.enabled` is true. The steps come from the story's play function (its `step()` calls) or the playground's e2e test: copy those actions into a steps file, never invent other ones, because the proof should be what the test checks.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/record.mjs" --id <delivery-id> --story <story-id> --steps <steps.json> --note "<what the flow shows>"
```

With `crop: content` the video frames only the area the steps use, enlarged so it stays sharp, with a short pause between steps. It stops at `video.maxSeconds` (it says so when it cut), converts to `video.format` (mp4 or gif) when ffmpeg is installed, and keeps webm otherwise. Without Playwright's video recorder it saves the flow as numbered frames in one image and says how to install the recorder: report that, and install it only with the person's yes. `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"` tells beforehand: exit 1 means the ffmpeg build is missing and prints `npx playwright install ffmpeg`, needed once per machine and Playwright version, CI included.

## 3. The note

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/note.mjs" --id <delivery-id> --summary "<one paragraph: what changed and what to look at>"
```

It writes `note.md` next to the evidence from `evidence.noteTemplate` (or the built-in one), in the `languages.specs` language, with the side-by-side images in place of the single ones, and prints where it goes (`attachTo`) and whether the local copy is kept. The summary is for people: what changed and where to look ("the error text now sits below the field at 375 px").

The reply to the person shows the note, then one line with where it goes (the `attachTo` targets, by name: the PR, the tracker issue) and when: `delivering` attaches it when the delivery is marked delivered, after the person's yes. Nothing is attached by this skill.

## 4. Share

`delivering` shares the evidence when the delivery is marked delivered, to the places `note.mjs` printed in `attachTo`:

- **`tracker`** (default): the tracker issue; the PR when there is no tracker. **`pr`**, **`both`**, or **`none`** (nothing attached; say so).
- Attaching is visible to other people, so it lists the files and where they go and waits for the person's yes.
- **Not kept** (`kept: false`, the default folder inside the delivery): the attachment is the only lasting copy; `delivering` says the local evidence is deleted with the plan.
- **Kept** (`paths.evidence` outside the deliveries folder): the issue or PR links the kept files; no warning.

## When something is missing

| Missing | Do |
|---|---|
| Playwright (exit 3) | give the story's direct link so the person can see it, and offer to install Playwright; never install it without a yes |
| Before server not running | start it on the base branch in a temporary worktree; if that is not possible, take only the after shots and say the before is missing |
| Playwright's ffmpeg build (`check-recorder.mjs` exit 1) | numbered frames in one image; offer `npx playwright install ffmpeg`, run only on a yes |
| ffmpeg for mp4 or gif | keep webm and say so |

## How to verify

- `index.md` lists every file with its note; with `side-by-side`, one pair image per story × viewport × theme.
- Files match the settings: viewports, themes, format; no video when `video.enabled` is false.
- `note.md` follows the template, in the specs language.
- Anything attached to an issue or PR was attached after an explicit yes.

## Examples

1. **Text field error message moves below the field; config with themes light and dark.** Acceptance: before and after at every viewport in both themes, composed side by side, note in the specs language; attaching waits for the yes.
2. **New checkout step in a playground; `video.format: mp4`, no ffmpeg.** Acceptance: a webm from the e2e test's steps, under `maxSeconds`, with the line saying mp4 needs ffmpeg; no invented click script.
3. **Rounding fix in a price calculation.** Acceptance: `visual-changes.mjs` exits 1; no screenshots or video; the delivery points to the test that reproduces the bug.

## Maintenance

- Sources: plugin spec, section "Evidências"; table "Cada etapa só roda quando".
- Written 2026-12-12.
- Known limits: video needs Playwright's ffmpeg build (without it, frames in one image); mp4 and gif need ffmpeg on PATH; attachment size limits vary by tracker and git host.
