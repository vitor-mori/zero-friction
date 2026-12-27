---
name: writing-changelogs
description: Writes the changelog entry that tells users of a package what changed for them and how to migrate, only when the public API, visible behavior or default look changes, in the place the project's changelog comes from (a buffer or Unreleased section, a change file for changesets or Nx version plans, or the commit text when a tool generates it from history). Adds step-by-step migration for breaking changes, and in a library writes RELEASE-SUMMARY.md for the release in the `languages.release` language. Use when an implementer report or block file sets "Public API changed" to yes, after the person approves a breaking change, or when the person asks for a "changelog", "release notes", "release summary" or "migration guide". Not for internal refactors or fixes with no visible change, for the reason behind a change (that goes in the spec's History through writing-specs), or for the usage skill text itself (authoring-skills).
---

# Writing changelogs

A changelog answers two questions for someone who uses the package: what changes for me, and what do I do about it. Anything else (why the team chose this, how the code is organized) belongs in the subject spec's History, where maintainers look for it. Keeping the two apart is what stops the changelog from growing with every commit.

## Trigger

Write an entry only when a change alters, for users of the package:

- the public API (exports, inputs, outputs, events, tokens, CLI flags, config keys);
- visible behavior (what happens when they use it);
- the default look (what they see without changing anything).

The signal is the `Public API changed: yes: <what>` line in a block file or in the implementer's report; treat visible behavior and default look as part of that flag. In a small change done in the main session, ask yourself the same question. `Public API changed: no` means no entry, even if many files changed.

Decide per project the change touches: `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs" for <file>` gives its `project.type`, and a workspace can mix apps and libraries. A project with no changelog (type `app` and no `CHANGELOG.md` in its path) gets no entry; mention the user-visible change in the PR description instead.

## 1. Collect

- Read every block file of the delivery (`.zero-friction/deliveries/<id>/*.md`) and keep the `Public API changed` lines.
- Read the diff of the public entry points to confirm what each line claims; the flag can be wrong in both directions.
- For each change, find who is affected: which packages or apps import the changed names (search the repo, and the dependents the project knows about).

## 2. Find where it goes

First, where the project's changelog comes from: `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" detect` prints `changelog: <source>`. The source decides what you write ([references/sources.md](references/sources.md)):

- **commits** (Nx Release, release-please, git-cliff, Commitizen and the like generate it at release): no hand edit of `CHANGELOG.md`. The entry's words go into the commit that reaches the base branch, through `writing-commit-messages`: the subject or change line in user terms, a type the changelog shows, the migration in the breaking-change text.
- **files** (changesets, Nx version plans): one change file per user-facing change, with its bump and text.
- **buffer** or **none**: as below.

A library often keeps three texts that look alike but serve different readers, and each is written on its own; never propose merging them:

- **`CHANGELOG.md`:** the project's record, read in the repository; generated from commits or change files where the project does that.
- **`RELEASE-SUMMARY.md`:** a short human summary, reused in Storybook, issue comments and announcements. It follows the migration buffer entry by entry (section 5), not only at release.
- **The migration buffer or guide** (such as `CHANGES.md`, frozen per version): the steps that consumers' agents follow to migrate, shipped where those agents read them, because consumers who install the package never see the repository's `CHANGELOG.md`.

For a buffer, use the changelog that already exists: the `CHANGELOG.md` of each affected package in a monorepo, or the root one. Many libraries keep an "Unreleased" section (or a separate buffer file) that is frozen under the version number at release. Add to the unreleased part and leave frozen version sections untouched, because users and tools link to them. Follow the file's existing headings and order.

Write entries for people, in the `languages.release` language.

## 3. Write the entry

One line per change, in the user's terms:

- **Added / Changed / Fixed / Removed:** what they can now do or will now see.
- **Breaking:** what stops working, who is affected, and migration steps.

Migration steps for a breaking change:

1. What to search for in their code (the old name, the old import path).
2. Before and after, as short code.
3. Anything that cannot be migrated mechanically, and what to decide.

A breaking change is written only after the person's OK (base rule 4). The OK covers the entry; no compatibility shim or deprecated alias is added unless the person asks for one.

Before calling a change breaking, ask whether the thing was ever released: `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/published.mjs" <file> [--symbol <name>]` reads the last release tag (`changelog.tagPattern`, such as `{project}@*`). A file or name added since that tag reached nobody yet, so changing it needs no migration entry, only the entry for the addition itself.

Which entries go under Breaking is your call, not a question: decide from what a consumer's code would hit (a removed, renamed or narrowed public name, a changed type they import or implement, a default they rely on) and from `published.mjs`, and say in one line of the report which entries you filed as breaking and why. A type only the library builds and reads (a stream chunk the consumer never constructs) breaks nothing. The person's OK in base rule 4 is for making the break, asked before the code changes; it is not asked again to file the entry, and how to label a change is never a question to them. An entry you would file as breaking that has no OK in the plan (`Decided:`) or the conversation means the break was never agreed: stop and ask that, under base rule 4, before anything else.

## 4. Usage skill

In a library project, the consumer usage skill changes only when the way to use the package changes. Hand that to `authoring-skills`; this skill does not rewrite usage text.

## 5. Release summary (library)

When the project keeps `RELEASE-SUMMARY.md`, it is the summary of the coming version, kept in step with the migration buffer: in the same change that adds a consumer-facing entry to `CHANGES.md` (or the Unreleased section), add that change to the summary in words for people, naming the thing it is about (`NavService`, the time picker) so a reader and `records.mjs` can find it. An entry consumers do not see (a build or test change) is marked `<!-- internal -->` at its end and needs no summary line. `records.mjs` reports each new entry the summary does not cover as `missing`, and `push.mjs` refuses the push until it is covered or marked; six entries of one delivery once reached `CHANGES.md` and never the summary.

At release time, finish it next to the released package's changelog, replacing the previous one: a few paragraphs in `languages.release` that say what is new, what breaks and where the migration steps are. It is for people who will not read the changelog.

It can become a tracker issue comment and a chat notification (for example Teams) through a pipeline step; `tuning-pipelines` sets that step up. Posting it by hand to a tracker is visible to others, so it waits for the person's yes.

## How to verify

- Every `Public API changed: yes` in the delivery has an entry, and no entry exists without one.
- Each breaking entry has migration steps, and its "after" code uses names that exist in the new public API (search for them).
- Searching the repository for the old name finds only the changelog and the migration text, unless the person chose to keep usages.
- No entry explains internal reasons; those lines are in the spec's History.
- `records.mjs` shows no `release summary` item as `missing`: every new consumer-facing buffer entry has its summary line or the internal mark.

## Examples

1. **Input `kind` renamed to `variant` on the button (breaking), person said OK.** Acceptance: one "Breaking" entry naming the affected packages, a search hint for `kind=`, before/after code, and no deprecated `kind` alias.
2. **Button styles refactored with no visible difference.** Acceptance: no changelog entry; the spec's History gets the line if the subject changed.
3. **Default button color changed in a library.** Acceptance: one "Changed" line saying the new default and how to keep the old color; the reason stays in the button spec's History.

## Maintenance

- Sources: plugin spec, sections "Changelog da lib", "A base" (rule 4) and the particles migration table (changelog chain: buffer and freeze kept, trigger is the public API flag).
- Written 2026-12-12.
- Known limits: the trigger depends on the implementer's flag, which can be wrong, so step 1 checks the diff; release tooling (version bump, freeze) is the project's own and not run by this skill. Sources and tools: [references/sources.md](references/sources.md) (2026-12-22).
