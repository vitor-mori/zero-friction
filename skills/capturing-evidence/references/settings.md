# Evidence settings

All live under `evidence` in `.zero-friction/config.json`. A missing field takes the default.

| Field | Default | What it does |
|---|---|---|
| `viewports` | `[]` → `ui.viewports` (or 375 and 1280) | widths in px, one screenshot per width |
| `themes` | `["light"]` | `light`, `dark` or both |
| `themeSwitch` | `{ "by": "media" }` | how the page changes theme: `media` (the page's `prefers-color-scheme`), `class` (a class on `target`, default `html`; `values` per theme, e.g. `{ "dark": "dark-theme" }`, no class for light unless given), `attribute` (`name` on `target`, default `data-theme`, set to `values.<theme>` or the theme's name), `query` (`param` added to the URL, `{theme}` filled: `globals=theme:{theme}` for a Storybook theme global). The colour scheme is emulated in every mode. `shoot.mjs` exits 4 when light and dark come out the same image |
| `imageFormat` | `png` | `png` or `jpeg` (`jpegQuality`, default 80): jpeg for large pages and tight attachment limits |
| `crop` | `content` | `content`: the rendered component plus a margin; `viewport`: the whole window |
| `fullPage` | `false` | with `crop: viewport`, the whole scrolled page |
| `deviceScaleFactor` | `1` | 2 for sharp images on high-density screens (four times the bytes) |
| `beforeAfter` | `side-by-side` | `side-by-side`: each pair in one labelled image; `separate`: two files |
| `video.enabled` | `true` | `false`: flows get after screenshots only |
| `video.maxSeconds` | `120` | the whole video, every scene; recording stops there and says it cut |
| `video.format` | `mp4` | `mp4` (H.264: plays in Jira, GitHub, Slack and Safari), `webm` or `gif` (no sound). Converting and joining scenes need ffmpeg on PATH; without it the video stays as recorded |
| `video.width`, `video.height` | `1280`, `720` | the joined video's frame; each scene is scaled to fit and centred |
| `video.paceMs` | `900` | the shortest time a step stays on screen; a step with a caption stays at least as long as it takes to read it |
| `video.highlight` | `true` | ring the step's target and dim the rest |
| `video.ring` | blue, 3 px, radius 6, offset 4, dim | the ring in the project's own focus style: `color`, `width`, `radius`, `offset`, `dim` (`offset` may be negative, -12 to 24) (`none` for no shade). Set it from the design system's focus tokens; a CSS variable of the page works (`var(--focus-ring)`) |
| `video.captions` | `true` | the step's label in a band at the bottom of the frame, same size and place in every scene |
| `video.cards` | `true` | a full-frame card with the scene's title and description before it; the outro list at the end |
| `video.sheet` | `true` | a contact sheet next to the video: one frame per step with its caption |
| `audio.music` | `none` | `synth` (a soft generated track) or the path of an audio file the project may use |
| `audio.musicVolume` | `0.5` | 0 to 1, over the track brought to a standard loudness first: 1 is full, 0.5 a background level, the same for any file |
| `ffmpeg` | `""` | the path of the ffmpeg to use on this machine; set it in the user file (`config.mjs set evidence.ffmpeg <path> --user`). Empty: `ZF_FFMPEG`, `FFMPEG_PATH`, the project's `ffmpeg-static` package, PATH, then the folders winget, Scoop and Homebrew link into. A path that no longer exists is reported and skipped. Setup installs ffmpeg (`addons.mjs`, add-on `ffmpeg`). ffprobe is not needed |
| `maxUploadMB` | `10` | larger videos are shrunk before attaching (GitHub's limit for videos on free plans); files still too large are named and left out |
| `attachTo` | `tracker` | `tracker` (the PR when there is no tracker), `pr`, `both`, `none` |
| `noteTemplate` | `""` | path to a markdown file with `{{title}}`, `{{id}}`, `{{summary}}`, `{{items}}` |
| `visualChangeGlobs` | styles, templates, stories, component files | changed files that count as a visual change |
| `mask` | `[]` | CSS selectors painted over (dates, avatars, random data), so before and after differ only by the change |
| `disableAnimations` | `true` | freezes animations and transitions, so shots do not catch a frame mid-move |

There is no narration (removed in 0.12.0); `audio.narration`, `tts`, `voice`, `lang` and `piperModel` from 0.11 are no longer read; `config.mjs validate` warns about them. Where the files live is `paths.evidence` (empty: inside the delivery folder, deleted when the plan closes). Attaching to Jira over REST also needs `tracker.url` (`https://<site>.atlassian.net`) and the tracker token and account email in `/plugin configure`; without them the Atlassian MCP v2 may upload (`uploadAttachmentToJiraIssue`). A Bitbucket PR gets the note as a comment, never the files (its API has none on comments).
