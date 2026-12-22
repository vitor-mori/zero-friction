# Evidence settings

All live under `evidence` in `.zero-friction/config.json`. A missing field takes the default.

| Field | Default | What it does |
|---|---|---|
| `viewports` | `[]` → `ui.viewports` (or 375 and 1280) | widths in px, one screenshot per width |
| `themes` | `["light"]` | `light`, `dark` or both: the page's `prefers-color-scheme` |
| `imageFormat` | `png` | `png` or `jpeg` (`jpegQuality`, default 80): jpeg for large pages and tight attachment limits |
| `crop` | `content` | `content`: the rendered component plus a margin; `viewport`: the whole window |
| `fullPage` | `false` | with `crop: viewport`, the whole scrolled page |
| `deviceScaleFactor` | `1` | 2 for sharp images on high-density screens (four times the bytes) |
| `beforeAfter` | `side-by-side` | `side-by-side`: each pair in one labelled image; `separate`: two files |
| `video.enabled` | `true` | `false`: flows get after screenshots only |
| `video.maxSeconds` | `120` | the whole video, every scene; recording stops there and says it cut |
| `video.format` | `mp4` | `mp4` (H.264: plays in Jira, GitHub, Slack and Safari), `webm` or `gif` (no sound). Converting and joining scenes need ffmpeg on PATH; without it the video stays as recorded |
| `video.width`, `video.height` | `1280`, `720` | the joined video's frame; each scene is scaled to fit and centred |
| `video.paceMs` | `900` | how long a step stays on screen when it is not narrated |
| `video.highlight` | `true` | ring the step's target and dim the rest |
| `video.captions` | `true` | the step's label at the bottom |
| `video.cards` | `true` | a card with the scene's title and description before it; the outro list at the end |
| `video.sheet` | `true` | a contact sheet next to the video: one frame per step with its caption |
| `audio.narration` | `false` | read each step aloud (its `say`, else its label) with the machine's text-to-speech; needs ffmpeg |
| `audio.music` | `none` | `synth` (a soft generated track) or the path of an audio file the project may use; lowered under the narration |
| `audio.musicVolume` | `0.12` | 0 to 1 |
| `audio.tts` | `auto` | `auto` (macOS `say`, Windows speech, piper with `audio.piperModel`, espeak-ng), `none`, or a command such as `mytts --text {text} --out {out} --lang {lang}` (run without a shell) |
| `audio.voice`, `audio.lang` | `""` | the voice name for the engine; the language (empty: `languages.specs`) |
| `ffmpeg` | `""` | the path of the ffmpeg to use on this machine; set it in the user file (`config.mjs set evidence.ffmpeg <path> --user`). Empty: `ZF_FFMPEG`, `FFMPEG_PATH`, the project's `ffmpeg-static` package, then PATH. ffprobe is not needed |
| `maxUploadMB` | `10` | larger videos are shrunk before attaching (GitHub's limit for videos on free plans); files still too large are named and left out |
| `attachTo` | `tracker` | `tracker` (the PR when there is no tracker), `pr`, `both`, `none` |
| `noteTemplate` | `""` | path to a markdown file with `{{title}}`, `{{id}}`, `{{summary}}`, `{{items}}` |
| `visualChangeGlobs` | styles, templates, stories, component files | changed files that count as a visual change |
| `mask` | `[]` | CSS selectors painted over (dates, avatars, random data), so before and after differ only by the change |
| `disableAnimations` | `true` | freezes animations and transitions, so shots do not catch a frame mid-move |

Where the files live is `paths.evidence` (empty: inside the delivery folder, deleted when the plan closes). Attaching to Jira over REST also needs `tracker.url` (`https://<site>.atlassian.net`) and the tracker token and account email in `/plugin configure`.
