# Privacy

zero-friction collects nothing unless you turn on its failure reports. This page says what those reports hold, where they go and how to stop them. The design and its limits are in [dev/adr/0002-failure-telemetry.md](dev/adr/0002-failure-telemetry.md).

## Failure reports (off unless you turn them on)

**Turning on.** Only your own user file turns them on: `telemetry.enabled: true` under `telemetry` in `%APPDATA%\zero-friction\config.json` on Windows, else `$XDG_CONFIG_HOME/zero-friction/config.json` or `~/.config/zero-friction/config.json`. A project's committed config can only turn them off. `ZF_CONFIG_HOME` does not move this file for these keys, and a user file that sits inside the project you are working in does not count, so a repository cannot turn reports on for you. Setup asks once per machine; its "yes to everything" leaves reports off.

**What is recorded.** Only the plugin's own failures and the friction in its flow: a script or hook that crashed, a call a plugin script refused, a gate that gave up after its last attempt, other script errors (these never leave the machine), the same plugin call made 3 times in a row with the same result, a guard or the exit gate stopping the same thing again and again, a step the plugin has a script for (`git push`, `git commit`, `git worktree add` or `remove`) typed by hand in a project set up with the plugin, and the exit gate cut off before it finished (mostly an interrupt). To count these, commands, their output and the reasons a guard gave are kept only as hashes; what a report can carry as text is the cleaned first sentence of a guard's reason and, for a repeated call, the script's subcommand (only if it is a word of the plugin). What you type to the agent is never read for these reports. Each is cleaned when it is recorded: paths, links, email addresses, secrets, quoted values, issue keys, hashes, numbers, IP addresses, times, the names of your project, its remotes, branches, packages and neighbouring folders, your user and host names, anything outside plain ASCII, and every word that does not appear in the plugin's own messages are replaced by placeholders such as `<path>` or `<w>`. `@`, `#` before a digit and `|` are replaced too, so a report can mention no one and link nothing.

**What is sent, and when.** At most once a day, in the background at session start or end, at most 5 groups. A group is sent once it was seen in 1 session (crash) or 2 sessions (everything else), and again only with new occurrences. Each report has exactly these fields:

| Field | Example |
|---|---|
| `fp` (the group's fingerprint) | `3f2a9c1b7d4e` |
| `kind` | `crash`, `usage`, `gave-up`, `repeat`, `loop`, `manual` or `cut-short` |
| `source` (a file of the plugin) | `scripts/delivery/push.mjs` |
| `signature` (the cleaned message) | `TypeError: Cannot read properties of undefined (reading <str>)` |
| `frames` (up to 3 lines of the plugin's own files) | `scripts/delivery/push.mjs:12` |
| `count`, `newSince`, `sessions`, `projects` (counts, at most 1000) | `3`, `1`, `2`, `1` |
| `versions`, `clients`, `platforms` (plugin versions, agents, operating systems) | `0.52.0`; `claude`; `linux` |
| `firstSeen`, `lastSeen` (days) | `2027-01-01`, `2027-01-02` |

There are no counts of installs or of runs that did not fail; each report carries occurrence, session and project counts, versions, agents and operating systems. No session id, project path or finer time leaves the machine: sessions and projects are counted from short hashes kept only locally.

**Where it goes.** To the maintainer's relay at `https://zero-friction-telemetry.vitor-mori.workers.dev` (a Cloudflare Worker, source in [dev/telemetry-relay/](dev/telemetry-relay/)), which turns each report into a **public, permanent GitHub issue** (or a comment on one) in [vitor-mori/zero-friction](https://github.com/vitor-mori/zero-friction/issues), labelled `telemetry`, with the relay's own GitHub account. No account of yours is used, and the plugin runs no `gh` or other program to send. Your IP address reaches Cloudflare, which runs the relay, and the maintainer can see it in the relay's logs when those are on; the relay keeps only a hash of it, for two days, to limit posts per address. `telemetry.endpoint` in your user file points to another `https://` relay, or, set to `""`, keeps every report on your machine.

When reports are on and where they go changes (the first time, or another endpoint), the next session shows one message saying so. The maintainer deletes an issue on request.

**Without network access to the relay.** A session in an environment that cannot reach the relay's host (a cloud session whose network proxy lets only some hosts through, a machine offline or behind a firewall) sends nothing: the reports stay on that machine, and `telemetry.mjs status` says the last try could not reach the endpoint (network or proxy), apart from a relay that answered and refused. Reports are on only where your user file turns them on, so a cloud session with no user file of yours records none. A report the relay refuses is kept on the machine and not offered again until the plugin version changes, or after two days when the relay said it is older than your plugin; `list` shows the relay's reason.

**What stays on your machine.** `~/.zero-friction/telemetry/` (folder 0700, files 0600 where the system has modes): `events.jsonl` (the cleaned events, kept 90 days and at most 1 MB) and `state.json` (what was reported where), `flow/` (each session's counts, as hashes) and `running/` (the exit gate's mark while it runs, with the project folder and the session id, deleted when the gate's process ends); both go at the session's end, and anything older than 7 days is deleted at every session start and end, even with reports off. `node <plugin>/scripts/telemetry/telemetry.mjs status` says whether reports are on and where they go; `preview` shows the exact text of the next send; `list` shows everything recorded; `purge` deletes it all.

**Turning off.** Any one of these, or `telemetry.endpoint: ""` to record without sending: `telemetry.enabled: false` in your user file; `ZF_TELEMETRY=off` (or `0`, `false`, `no`) or `DO_NOT_TRACK=1` in the environment; `telemetry.enabled: false` in a project's config for that project.

## Other network use

The plugin's other features reach the network only when you use them or approve them in setup: your own git host (pushes, pull requests, pipelines), your own issue tracker (comments and attachments on your issues), the installers of add-ons you approve (and, in cloud sessions, only the ones you opted in to), and friction feedback sent as an issue to this repository only with text you approved. The commands your project's checks run are your project's own.

## Read on your machine only

The [mods](README.md#mods-claude-code-only) count the slash commands you typed in Claude Code, from its prompt history on this machine, to show your most used ones: names and counts, never arguments. `mods_suggestions` off stops this read. They keep only the names already suggested to you and when the last one was shown, and the last reading of your plan limits (the share used and when each resets), in Claude Code's own plugin storage. They read the effort level, and nothing else, from Claude Code's settings files. They send nothing.

## Contact

Questions, or a request to delete an issue: [github.com/vitor-mori/zero-friction/issues](https://github.com/vitor-mori/zero-friction/issues).
