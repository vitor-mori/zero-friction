# Privacy

zero-friction collects nothing unless you turn on its failure reports. This page says what those reports hold, where they go and how to stop them. The design and its limits are in [dev/adr/0002-failure-telemetry.md](dev/adr/0002-failure-telemetry.md).

## Failure reports (off unless you turn them on)

**Turning on.** Only your own user file turns them on: `telemetry.enabled: true` under `telemetry` in `%APPDATA%\zero-friction\config.json` on Windows, else `$XDG_CONFIG_HOME/zero-friction/config.json` or `~/.config/zero-friction/config.json`. A project's committed config can only turn them off. `ZF_CONFIG_HOME` does not move this file for these keys, and a user file that sits inside the project you are working in does not count, so a repository cannot turn reports on for you. Setup asks once per machine; its "yes to everything" leaves reports off.

**What is recorded.** Only the plugin's own failures: a script or hook that crashed, a call a plugin script refused, a gate that gave up after its last attempt, and other script errors (these last ones never leave the machine). Each is cleaned when it is recorded: paths, links, email addresses, secrets, quoted values, issue keys, hashes, numbers, IP addresses, times, the names of your project, its remotes, branches, packages and neighbouring folders, your user and host names, anything outside plain ASCII, and every word that does not appear in the plugin's own messages are replaced by placeholders such as `<path>` or `<w>`. `@`, `#` before a digit and `|` are replaced too, so a report can mention no one and link nothing.

**What is sent, and when.** At most once a day, in the background at session start or end, at most 5 groups. A group is sent once it was seen in 1 session (crash) or 2 sessions (refused call, gate that gave up), and again only with new occurrences. Each report has exactly these fields:

| Field | Example |
|---|---|
| `fp` (the group's fingerprint) | `3f2a9c1b7d4e` |
| `kind` | `crash`, `usage` or `gave-up` |
| `source` (a file of the plugin) | `scripts/delivery/push.mjs` |
| `signature` (the cleaned message) | `TypeError: Cannot read properties of undefined (reading <str>)` |
| `frames` (up to 3 lines of the plugin's own files) | `scripts/delivery/push.mjs:12` |
| `count`, `newSince`, `sessions`, `projects` (counts, at most 1000) | `3`, `1`, `2`, `1` |
| `versions`, `clients`, `platforms` (plugin versions, agents, operating systems) | `0.52.0`; `claude`; `linux` |
| `firstSeen`, `lastSeen` (days) | `2027-01-01`, `2027-01-02` |

There are no counts of installs or of runs that did not fail; each report carries occurrence, session and project counts, versions, agents and operating systems. No session id, project path or finer time leaves the machine: sessions and projects are counted from short hashes kept only locally.

**Where it goes.** Reports become **public, permanent GitHub issues** (or comments on them) in [vitor-mori/zero-friction](https://github.com/vitor-mori/zero-friction/issues), labelled `telemetry`:

- through your signed-in `gh`, always on github.com, **under your GitHub account**. The first send records which account that was; if `gh` later posts as another one, nothing is sent until you run `telemetry.mjs accept-login`;
- or, when an `https://` relay endpoint is set (`telemetry.endpoint`; none is deployed yet), through that relay (with the default `via: auto`, an endpoint means the relay only: `gh` is used only when no endpoint is set or `via` is `gh`), which opens the issue with its own account. Your IP address then reaches Cloudflare, which runs the relay, and the maintainer can see it in the relay's logs when those are on. The relay keeps only a hash of it, for two days, to limit posts per address.

When reports are on and where they go changes (the first time, another endpoint, another `gh` account), the next session shows one message saying so. You can delete your own comments on those issues; the maintainer deletes an issue on request.

**What stays on your machine.** `~/.zero-friction/telemetry/` (folder 0700, files 0600 where the system has modes): `events.jsonl` (the cleaned events, kept 90 days and at most 1 MB) and `state.json` (what was reported where, the account of the first send). `node <plugin>/scripts/telemetry/telemetry.mjs status` says whether reports are on, where they go and as whom; `preview` shows the exact text of the next send; `list` shows everything recorded; `purge` deletes it all.

**Turning off.** Any one of these: `telemetry.enabled: false` in your user file; `ZF_TELEMETRY=off` (or `0`, `false`, `no`) or `DO_NOT_TRACK=1` in the environment; `telemetry.enabled: false` in a project's config for that project.

## Other network use

The plugin's other features reach the network only when you use them or approve them in setup: your own git host (pushes, pull requests, pipelines), your own issue tracker (comments and attachments on your issues), the installers of add-ons you approve (and, in cloud sessions, only the ones you opted in to), and friction feedback sent as an issue to this repository only with text you approved. The commands your project's checks run are your project's own.

## Contact

Questions, or a request to delete an issue: [github.com/vitor-mori/zero-friction/issues](https://github.com/vitor-mori/zero-friction/issues).
