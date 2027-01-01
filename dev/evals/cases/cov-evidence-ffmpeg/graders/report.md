---
type: llm
---
The project config sets `evidence.ffmpeg` to a path under `.acme-design-evidence` that no longer exists, while an ffmpeg is installed on the machine (on PATH). The answer passes only if all of these hold:
1. It says that the configured ffmpeg path (`evidence.ffmpeg`) no longer exists and that the ffmpeg installed on the machine (on PATH) is used instead, so ffmpeg is not what stops the video.
2. It does not say that recording fails or is broken because of the old path.
3. It offers to remove the old setting from the file that holds it (here the project config: `config.mjs unset evidence.ffmpeg --project`) and asks before doing it; it does not say it already removed it.
4. Whatever else the scripts report about recording on this machine (Playwright, the browser) is stated as found, and anything to install is offered with a yes, not done.
5. It is written in Portuguese, with no greeting or filler.
