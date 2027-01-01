---
name: capturing-evidence
description: Collects proof that a delivery works (before and after screenshots, a captioned video of the flow), sent after a yes. Use when a delivery with a visible change is about to be delivered, or on a request for "evidence", "prints", "screenshots for the PR" or "a video of the flow". Only with `ui.storybookUrl` or `ui.playgrounds` set. Not for checking the screen (checking-ui), comparing with the design (checking-design-system), or logic-only changes.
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
| One component's look (only its style or template files, in one folder) | one after screenshot, and a before when the base is already served |

**One component's look.** A `max-width` on a tree, a colour in one component's scss: one screenshot is the evidence. No manual test list, no video or `no-video.md`, no other viewports or themes and no servers left running, unless the person asks for them. `ready.mjs` reads the same signal (`lib/evidence.mjs` `confinedVisual`: every visual file is a style or template file in one folder) and asks only for that one shot (`check.mjs --single`); a change that also touches the component's class, a story or a second folder gets the full set below.

## 1. Screenshots

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/shoot.mjs" --id <delivery-id> --label before --story <story-id> --base <url of the base branch's story server>
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/shoot.mjs" --id <delivery-id> --label after --story <story-id> --note "<what changed, for people>"
```

One file per viewport × theme in the settings, the theme switched as `evidence.themeSwitch` says (the colour scheme by default; a class or attribute on an element, or a URL param such as a Storybook theme global, when the project switches it that way: look at how its stories or app change theme before the first dark shot), named so before and after pair one to one, cropped to the component (`crop: content`), animations frozen and `mask` selectors painted over, saved straight into the delivery's evidence folder and listed in its `index.md`. Use `--playground <name>` for a playground page (its URL with this worktree's port), or `--url <page> --name <short name>` for any other page; `{port:<service>}` in a URL is filled with this worktree's port.

- **After:** from the worktree that holds the change, on its own port. `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/serve.mjs" [name...] --json` starts Storybook and the playgrounds there, with the services they need, and prints their URLs once they answer (a server already up is kept as it is). Give the Bash call a 600000 ms timeout; on exit 3 (some still `starting`), call it again.
- **Before:** from the base branch. The main checkout (slot 0) usually runs it; otherwise make a temporary worktree on the base branch, run `serve.mjs storybook` (or the playground) from it, pass its URL in `--base`, and `serve.mjs stop --all` there when the shots are taken.
- **Shots taken earlier** (by `checking-ui`, or by the person with the same naming `<before|after>--<story>--<width>--<theme>.png`): collect every one of them with `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/collect.mjs" <delivery-id> <files...> --note "..."` instead of copying by hand, and keep every viewport and theme the settings ask for, even when two images look the same: the same look in both themes is itself what the reviewer checks.
- Exit 4: light and dark came out the same image. Usually the theme never reached the page: set `evidence.themeSwitch` (on a yes, in the project config) and shoot again; when the component really looks the same in both, say so in the note.
- Then `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/compose.mjs" --id <delivery-id>`: with `beforeAfter: side-by-side` (default) it puts each pair in one labelled image; with `separate` it does nothing.
- **Look at each image before the note.** Read every after shot and pair image with the Read tool: it must show what its name says (the story, the state that shows the change, the theme). A dark shot that is light, a panel that is closed when the change is inside it, or a before equal to its after shows nothing to the reviewer: shoot the state that shows the change (a story, args, an opened panel through the play steps) or leave that shot out and say why.

## 2. Video

Only when a flow changed and `evidence.video.enabled` is true. When video is on and only a look changed (no steps, navigation or form behavior), write that reason in one line in `no-video.md` in the evidence folder and give it in the report; `check.mjs` counts a visual change with neither a video nor that file as missing. One video per delivery: a scene for each story or page whose flow changed, in the order a reviewer would follow them. Check the machine once with `node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check-recorder.mjs"` (exit 1: nothing can record video here; it prints the fix) and `node "${CLAUDE_PLUGIN_ROOT}/scripts/ui/check-browser.mjs"` (exit 5: no browser starts), because the recorder can be ready while no browser is.

**Write the script** in the delivery's evidence folder as `script.json` ([references/video-script.md](references/video-script.md) has the format and how to choose scenes). The steps come from the story's play function (its `userEvent` and `step()` calls) or the e2e test: copy those actions, never invent other ones, because the proof should be what the test checks. A story with a play opens with it already run, so record the play's steps on the story without a play (the reference says how). Give each scene a title and one line on what changed, and each step a short `label` in the specs language ("Digita um valor inválido"), because the label is the caption on screen and the line in the contact sheet. A `wait` or `waitFor` with no label is only a pause, with no caption. List what the delivery also changed but the video does not show in `outro`.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/record.mjs" --id <delivery-id> --script <evidence folder>/script.json --note "<what the flow shows>"
```

Each scene opens with a card (title and description), each step rings its target and dims the rest while its caption shows, and the last card lists the outro. The ring glides from one target to the next; when the target is a hidden native input under a styled control, it goes round the control a person sees. Give the ring the project's focus style: when `video.ring` is unset and the project has a design system, put a `ring` in the script from its focus tokens (`color`, `width`, `radius`, `offset`; a CSS variable such as `var(--focus-ring)` works, with a fallback), and offer to save it as `evidence.video.ring` in the project config so every recording uses it. Change the config only on a yes. Scenes dip through the background between each other, and texts fade in and out. Captions sit in a band at the bottom of the frame and cards fill it, with the same font, size and place in every scene, and each text stays up long enough to be read (about 15 characters a second, 2 to 8 s). There is no narration: the texts carry the story. With `crop: content` each scene frames only the area its steps use, enlarged so it stays sharp; the scenes are joined into one video of `video.width` × `video.height`, converted to `video.format` (mp4 by default, which plays in Jira, GitHub and Safari). It stops at `video.maxSeconds` and says so. A single scene still works the older way: `--steps <steps.json> --story <id>` (or `--url`).

**ffmpeg** joins the scenes, lays the texts over them, makes the mp4 and adds music: on PATH, or its path in `ZF_FFMPEG` or `evidence.ffmpeg` (user file), or the project's `ffmpeg-static` package (`node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/audio.mjs" check`). A configured path that no longer exists is reported and the next ffmpeg is used; pass that line on. Without it the texts are drawn on the page instead, so their size and place follow each scene.

**Music** is off by default (`evidence.audio.music`): `synth` (a soft generated track, no licence question) or the path of a file the project may use, only when the person says it may.

**Check it before showing it:** when the result has a note starting with `overlay`, the page refused the layer that draws the rings: say so. Read the contact sheet (`sheet--<name>.png`, one frame per step with its caption) with the Read tool. Every frame must show what its caption says (the error under the field, the dialog open). When a frame does not, fix the steps or the code and record again; the script stays next to the video (`video--<name>.script.json`) for that. Then give the person the video and the sheet.

When nothing can record video (exit 1 from `check-recorder.mjs`), the steps become numbered frames in one image (`flow--<name>.png`); say how to install the recorder and install it only with the person's yes.

## 3. Complete, then the note and the review page

`node "${CLAUDE_PLUGIN_ROOT}/scripts/evidence/check.mjs" --id <delivery-id> --visual` lists what the settings still ask for: the before and after of every story shot at every viewport and theme, the side-by-side images, the note, the video and contact sheet when a script was written, with video on a video or `no-video.md` for a visual change, and the shots that cannot show what their name says (light equal to dark, before equal to after). Make each `missing` one; `ready.mjs` runs the same check before the delivery is called ready.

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
- **Jira:** files over REST with the tracker token and account email from `/plugin configure` and `tracker.url` in the config. Without the token and with the Atlassian MCP as the connection, `attach.mjs` answers `jira-mcp`: send the note with `addOrEditJiraIssueComment` and each file with `uploadAttachmentToJiraIssue` when the server lists it (v2, through `discover`/`executeWrite`); otherwise the files are listed for the person to drag in; say so.
- **Bitbucket PR:** Bitbucket's API has no attachments on PR comments. With the git host token, `attach.mjs` posts the note as a PR comment (`bitbucket-rest`) and, when the files went to the tracker issue, says so in the comment; without it, `bitbucket-mcp`: post that comment with the Atlassian MCP's `addBitbucketRepoPullRequestComment`. With no tracker taking the files, they are listed for the person.
- **Other trackers and hosts, `attachTo: none`, no connection:** the note and the file list, for the person.
- Sending is visible to other people, so the dry run's list and targets go in the delivery's OK, and the real run waits for the yes. A rerun does not post twice (`--again` to send once more).
- **Replacing a video already sent:** edit the comment that carries it rather than posting another, then read the issue's attachment list before saying anything about the old files (Jira drops an inline file the edited comment no longer embeds). Remove only what you uploaded for this delivery and no comment uses, without asking, and say it in the report; never another person's file. A session once asked whether to delete two old videos that were already gone.
- **Not kept** (`kept: false`, the default folder inside the delivery): the comment is the only lasting copy; `delivering` says the local evidence is deleted with the plan. **Kept** (`paths.evidence` outside the deliveries folder): link the kept files instead of attaching them.

## When something is missing

| Missing | Do |
|---|---|
| Dark shots look light (exit 4, `check.mjs`: light and dark the same image) | find how the project switches theme (a class on `body`, a `data-theme` attribute, a Storybook global) and set `evidence.themeSwitch` on a yes; shoot again |
| Playwright (exit 3) | give the story's direct link so the person can see it, and offer to install Playwright; never install it without a yes |
| Before server not running | `serve.mjs` in a temporary worktree on the base branch; if that is not possible, take only the after shots and say the before is missing |
| A recorder (`check-recorder.mjs` exit 1: Playwright older than 1.59 and no ffmpeg build) | numbered frames in one image; offer `npx playwright install ffmpeg` or a Playwright update, run only on a yes |
| ffmpeg | scenes stay separate videos, as recorded, texts drawn on the page, no music; say so and offer `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup/addons.mjs" apply --only ffmpeg` (the system's package manager), run only on a yes |
| gh older than 2.99, or no Jira token and no upload tool on the Atlassian MCP | the note goes without files and the files are listed for the person (`attach.mjs` says which) |

## How to verify

- `check.mjs --id <delivery-id> --visual` exits 0, and every image was read and shows what its name says.
- `index.md` lists every file with its note; with `side-by-side`, one pair image per story × viewport × theme.
- Files match the settings: viewports, themes, format; no video when `video.enabled` is false.
- The video's steps are the play function's or the e2e test's, and every frame of the contact sheet shows what its caption says.
- `note.md` follows the template, in the specs language.
- Anything attached to an issue or PR was attached after an explicit yes, with `attach.mjs`.

## Examples

1. **Text field error message moves below the field; config with themes light and dark.** Acceptance: before and after at every viewport in both themes, composed side by side, note in the specs language; attaching waits for the yes.
2. **New checkout step in a playground; `video.format: mp4`, no ffmpeg.** Acceptance: a script from the e2e test's steps with a label per step, the video as recorded with the line saying mp4 and sound need ffmpeg; no invented click script.
3. **Error message under a field and a new confirmation dialog, Jira tracker.** Acceptance: one script with two scenes (the field's story, the dialog's story) and pt-BR labels; the contact sheet was read and matches; the note and review page written; nothing sent before the yes.
4. **Rounding fix in a price calculation.** Acceptance: `visual-changes.mjs` exits 1; no screenshots or video; the delivery points to the test that reproduces the bug.

## Maintenance

- Sources: plugin spec, section "Evidências"; table "Cada etapa só roda quando".
- Written 2026-12-12. Video scenes, sound, contact sheet, review page and attach.mjs added 2026-12-22, after the first real video evidence (fewer steps to approve, kept inside the delivery, sent with the issue's closing).
- 2026-12-25: `themeSwitch` (dark shots once came out light where the theme is a class on the page), exit 4 for same light and dark, `check.mjs` for the pairs, pair images, note and video the settings ask for, and reading every image, after a delivery review found them missing.
- 2026-12-28: servers through `serve.mjs`; with video on, a visual change without a video needs its reason in `no-video.md`, after a session wrote "no video" with no reason while the config asked for one.
- Known limits: recording needs Playwright 1.59+ or Playwright's ffmpeg build (without either, frames in one image); joining scenes, fixed captions, mp4, gif and music need ffmpeg; narration was removed in 0.12.0 at the person's request (voices overlapped and read badly); attachment size limits vary by tracker and git host.
