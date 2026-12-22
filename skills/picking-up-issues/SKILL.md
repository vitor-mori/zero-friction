---
name: picking-up-issues
description: Lists the issues assigned to the person in the tracker set in the config that have no spec or delivery plan yet, and asks, for all of them at once, whether each becomes a new spec, an edit of an existing spec, a small delivery with no spec, or waits. Also summarizes what changed since the last session (PRs, pipelines, comments, new issues) at the start of the day. Use when the person asks what is assigned to them, what to pick up next, what changed since yesterday, or to triage their issues. Not for working on one issue already chosen (use handling-requests) and not for editing issues on its own.
---

# Picking up issues

The tracker holds what was asked; the specs and delivery plans hold what is being done. This skill finds the gap between them and lets the person decide, in one message, what happens to each issue.

## 1. Connect

Read `tracker` with `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" get tracker`: `kind`, `connection` (the MCP server, CLI or API chosen at setup) and `issuePattern` (the key format, such as `PRT-\d+`). If `kind` is `none`, say the tracker is not set up and offer `setting-up-projects`; stop there.

The SessionStart hook does not read the tracker; this skill runs when the person asks.

## 2. List what has no spec or plan

1. Fetch the open issues assigned to the person through the configured connection.
2. For each key, check whether work already exists:
   - Grep the specs folder (`config.mjs get paths.specs`) for the key; each `<area>/<subject>/spec.md` records issue keys in its History table.
   - Check `.zero-friction/deliveries/` for a folder with that key, and `status.mjs --json` for open deliveries.
   - Check `backlog.mjs list --json` for an item with that issue: it is planned already; list it as "planned for later" rather than as new.
   - Check for an open PR or branch that mentions the key, through `gitHost.connection`.
3. Keep the issues with none of these.

## 3. Propose, all at once

For each remaining issue, read its title and description, find the subject and its existing spec (same search as `writing-specs`), and recommend one of:

- **Edit an existing spec:** the subject has a spec; the issue changes it.
- **New spec:** a subject with no spec that the issue builds or changes substantially.
- **Small delivery, no spec:** a fix or tweak that only needs a History row or nothing.
- **Later:** blocked, unclear, or lower priority than the rest. With a yes, it becomes a backlog item linked to the issue (`backlog.mjs add <KEY> ... --issue <KEY>`), so the plan is not lost.

Ask in one numbered message, in the person's language, with the recommendation and its reason in half a sentence per issue, so "yes" accepts all (`asking-questions` format):

```text
1. PRT-130 "Select loses value on reload": small delivery, no spec; it is a bug in components/select.
2. PRT-131 "Date picker": new spec, components/date-picker; no spec exists.
3. PRT-132 "Rename tokens": later; it needs the token naming ADR first.
```

Then hand each accepted issue to `handling-requests`.

## 4. Changing an issue

Triage itself never edits an issue. Once an issue becomes work, `updating-issues` takes over: it starts the delivery from that issue and writes to it (comment, link, status, assignee, task list) as the project's `issueUpdates` says, asking with the exact text unless the project chose mode auto.

## Start of day

When the person asks what changed, or starts the day: summarize since the last session, in a few lines grouped by kind: PRs (new reviews, merges, conflicts), pipelines (red or fixed), comments that mention or wait on the person, new assigned issues. Skip groups with nothing in them. Use the git host and tracker connections from the config; the open deliveries come from `status.mjs`.

## Examples

1. "What's assigned to me?" with three issues, one already in a spec's History. → Lists two, each with a recommendation, in one message. Acceptance: the issue already in a spec's History is not listed.
2. Person answers "yes". → Each issue goes to `handling-requests`; no issue is edited. Acceptance: no write call to the tracker without a separate yes for that edit.
3. `tracker.kind: "none"`. → One line saying the tracker is not set up and offering setup. Acceptance: no tracker call attempted.

## Maintenance

- Sources: `dev/SPEC.md` section "Issues atribuídas"; `scripts/config/templates/config.json` (`tracker`).
- Date: 2026-12-12.
- Known limits: "since the last session" depends on what the connection can filter by date; when it cannot, use the last 24 hours and say so in one line.
