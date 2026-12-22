---
name: capturing-evidence
description: Collects proof that a delivery works, kept inside the delivery so the agent, the person and product can check it. Before and after screenshots of the story or playground when the look changes, side by side; one video when a flow matters, a scene per story or page with the steps of the play function or e2e test, each target ringed and captioned, optional narration and music, and a contact sheet the agent reads to check each step. Follows the config's `evidence` settings, writes the note and a review page, and sends them to the tracker issue or PR when the delivery closes, after a yes. Use when a delivery with a visible change is about to be delivered, or when the person asks for "evidence", "prints", "screenshots for the PR" or "a video of the flow", even when the change may not be visual: this skill decides. Only when `ui.storybookUrl` or `ui.playgrounds` is set. Not for checking whether the screen is right (checking-ui), comparing with the design (checking-design-system), or logic-only changes.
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

Only when a flow changed and `evidence.video.enabled` is true. One video per delivery: a scene for each story or page whose flow changed, in the order a reviewer would follow them. Check the machine once with `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"` (exit 1: nothing can record video here; it prints the fix).

**Write the script** in the delivery's evidence folder as `script.json` ([references/video-script.md](references/video-script.md) has the format and how to choose scenes). The steps come from the story's play function (its `userEvent` and `step()` calls) or the e2e test: copy those actions, never invent other ones, because the proof should be what the test checks. A story with a play opens with it already run, so record the play's steps on the story without a play (the reference says how). Give each scene a title and one line on what changed, and each step a short `label` in the specs language ("Digita um valor inválido"), because the label is the caption on screen and the line in the contact sheet. With narration on, add `say` only where the spoken sentence should differ from the label. List what the delivery also changed but the video does not show in `outro`.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/record.mjs" --id <delivery-id> --script <evidence folder>/script.json --note "<what the flow shows>"
```

Each scene opens with a card (title and description), each step rings its target, dims the rest and shows its caption, and the last card lists the outro. With `crop: content` each scene frames only the area its steps use, enlarged so it stays sharp; the scenes are joined into one video of `video.width` × `video.height`, converted to `video.format` (mp4 by default, which plays in Jira, GitHub and Safari). It stops at `video.maxSeconds` and says so. A single scene still works the older way: `--steps <steps.json> --story <id>` (or `--url`).

**Sound** is off by default and set in `evidence.audio`; it needs ffmpeg, which joining scenes and mp4 need too: on PATH, or its path in `ZF_FFMPEG` or `evidence.ffmpeg` (user file), or the project's `ffmpeg-static` package (`node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/audio.mjs" check`).
- **Narration:** each step read aloud by the machine's own text-to-speech (macOS `say`, Windows speech, piper or espeak-ng on Linux, or the project's command in `audio.tts`), in `audio.lang` (default: the specs language). Each step waits as long as its sentence, so voice and screen stay together. Without an engine the captions carry the text and the result says so.
- **Music:** `synth` (a soft generated track, no licence question) or the path of a file the project may use; it is lowered while the narration speaks. Use a file only when the person says the project may use it.

**Check it before showing it:** when the result has a note starting with `overlay`, the page refused the layer and the video has no cards, rings or captions: say so. Read the contact sheet (`sheet--<name>.png`, one frame per step with its caption) with the Read tool. Every frame must show what its caption says (the error under the field, the dialog open). When a frame does not, fix the steps or the code and record again; the script stays next to the video (`video--<name>.script.json`) for that. Then give the person the video and the sheet.

When nothing can record video (exit 1 from `check-recorder.mjs`), the steps become numbered frames in one image (`flow--<name>.png`); say how to install the recorder and install it only with the person's yes.

## 3. The note and the review page

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/note.mjs" --id <delivery-id> --summary "<one paragraph: what changed and what to look at>"
```

It writes `note.md` next to the evidence from `evidence.noteTemplate` (or the built-in one), in the `languages.specs` language, with the side-by-side images in place of the single ones, and `review.html`: every image and video of the note on one page, for the person or product to look at before anything is sent. It prints where it goes (`attachTo`) and whether the local copy is kept. The summary is for people: what changed and where to look ("the error text now sits below the field at 375 px").

The reply to the person shows the note, then one line with where it goes (the `attachTo` targets, by name: the PR, the tracker issue) and when: with the closing of the delivery, after the person's yes, in the same comment as the closing update. Nothing is attached by this step.

## 4. Share

`delivering` sends the evidence when the delivery is marked delivered (step 7), with `attach.mjs`, in one comment with the files attached:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/attach.mjs" --id <delivery-id> --key <issue key> --dry-run --json   # what goes where, nothing sent
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/attach.mjs" --id <delivery-id> --key <issue key> [--prepend <closing comment file>] --json   # after the yes
```

- **GitHub issue or PR:** `gh issue|pr comment --attach` (gh 2.99 or newer); images and videos only. Videos larger than `maxUploadMB` (10 by default, GitHub's limit on free plans) are shrunk first.
- **Jira:** files over REST with the tracker token and account email from `/plugin configure` and `tracker.url` in the config; the Atlassian MCP server cannot upload files. Without the token, the note goes as the comment and the files are listed for the person to drag in; say so.
- **Other trackers and hosts, `attachTo: none`, no connection:** the note and the file list, for the person.
- Sending is visible to other people, so the dry run's list and targets go in the delivery's OK, and the real run waits for the yes. A rerun does not post twice (`--again` to send once more).
- **Not kept** (`kept: false`, the default folder inside the delivery): the comment is the only lasting copy; `delivering` says the local evidence is deleted with the plan. **Kept** (`paths.evidence` outside the deliveries folder): link the kept files instead of attaching them.

## When something is missing

| Missing | Do |
|---|---|
| Playwright (exit 3) | give the story's direct link so the person can see it, and offer to install Playwright; never install it without a yes |
| Before server not running | start it on the base branch in a temporary worktree; if that is not possible, take only the after shots and say the before is missing |
| A recorder (`check-recorder.mjs` exit 1: Playwright older than 1.59 and no ffmpeg build) | numbered frames in one image; offer `npx playwright install ffmpeg` or a Playwright update, run only on a yes |
| ffmpeg on PATH | scenes stay separate videos, as recorded, with no sound; say so and offer to install ffmpeg on a yes |
| A text-to-speech engine, with narration on | captions carry the text; name the engine for this system (`audio.mjs check`) |
| gh older than 2.99, or no Jira token | the note goes without files and the files are listed for the person (`attach.mjs` says which) |

## How to verify

- `index.md` lists every file with its note; with `side-by-side`, one pair image per story × viewport × theme.
- Files match the settings: viewports, themes, format; no video when `video.enabled` is false.
- The video's steps are the play function's or the e2e test's, and every frame of the contact sheet shows what its caption says.
- `note.md` follows the template, in the specs language.
- Anything attached to an issue or PR was attached after an explicit yes, with `attach.mjs`.

## Examples

1. **Text field error message moves below the field; config with themes light and dark.** Acceptance: before and after at every viewport in both themes, composed side by side, note in the specs language; attaching waits for the yes.
2. **New checkout step in a playground; `video.format: mp4`, no ffmpeg.** Acceptance: a script from the e2e test's steps with a label per step, the video as recorded with the line saying mp4 and sound need ffmpeg; no invented click script.
3. **Error message under a field and a new confirmation dialog, narration on, Jira tracker.** Acceptance: one script with two scenes (the field's story, the dialog's story) and pt-BR labels; the contact sheet was read and matches; the note and review page written; nothing sent before the yes.
4. **Rounding fix in a price calculation.** Acceptance: `visual-changes.mjs` exits 1; no screenshots or video; the delivery points to the test that reproduces the bug.

## Maintenance

- Sources: plugin spec, section "Evidências"; table "Cada etapa só roda quando".
- Written 2026-12-12. Video scenes, sound, contact sheet, review page and attach.mjs added 2026-12-22, after the particles video evidence (fewer steps to approve, kept inside the delivery, sent with the issue's closing).
- Known limits: recording needs Playwright 1.59+ or Playwright's ffmpeg build (without either, frames in one image); joining scenes, mp4, gif and sound need ffmpeg on PATH; narration uses the machine's own voices; attachment size limits vary by tracker and git host.
