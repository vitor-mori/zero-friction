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
| `video.maxSeconds` | `30` | recording stops there and says it cut |
| `video.format` | `webm` | `webm`, `mp4` or `gif` (mp4 and gif need ffmpeg on PATH) |
| `attachTo` | `tracker` | `tracker` (the PR when there is no tracker), `pr`, `both`, `none` |
| `noteTemplate` | `""` | path to a markdown file with `{{title}}`, `{{id}}`, `{{summary}}`, `{{items}}` |
| `visualChangeGlobs` | styles, templates, stories, component files | changed files that count as a visual change |
| `mask` | `[]` | CSS selectors painted over (dates, avatars, random data), so before and after differ only by the change |
| `disableAnimations` | `true` | freezes animations and transitions, so shots do not catch a frame mid-move |

Where the files live is `paths.evidence` (empty: inside the delivery folder, deleted when the plan closes).
