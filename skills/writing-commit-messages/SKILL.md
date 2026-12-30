---
name: writing-commit-messages
description: Writes and checks commit messages and PR titles in the project's convention (commitizen, commitlint, Nx Release, changesets, release-please, semantic-release, git-cliff). Use whenever a commit, PR title or squash message is written, the person asks for "a commit message", "conventional commits" or why a release or changelog missed a change, or a setup or health check of the commit convention. Not for the changelog entry (writing-changelogs) or setting up release tooling (setting-up-projects).
---

# Writing commit messages

A commit message has two readers: the developer who runs `git log` and, when the project generates its changelog from history, every user who reads the release notes. Tools such as Nx Release, release-please and git-cliff read the commits on the base branch and nothing else, so a message in the wrong shape drops a change from the changelog or bumps the wrong version.

## 1. Read the convention

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" detect
```

It reports the convention in effect (`conventional` or `none`) and why, the tools found with their role (prompt, lint, version, changelog), the hooks and pipeline steps that check messages, the allowed scopes, where the changelog comes from, and what share of recent commits follow Conventional Commits. The config's `commits` settings win over what is detected; `auto` means "go by the repository".

What the repository uses stays: a project with commitizen keeps commitizen, one with its own types keeps them. Suggestions for a project with none come from `setting-up-projects`, never from a commit on the way.

## 2. Write the message

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" message --type fix --scope select --subject "keep the chosen value when the options reload" --issue PRT-130
```

- **Type:** `feat` for something users can now do, `fix` for something that now works, `perf` when it is faster; `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `style` for changes users do not see. Changelog tools show only `feat`, `fix`, `perf` and breaking changes by default, so a user-visible change typed `refactor` disappears from the release notes.
- **Scope:** the project or package the change is about, from the allowed list when there is one (`scopes`). When the project has a general scope (`scopeList`) and also allows library names (`projectScopes`), use the library's name for a change that only that library's consumers see (one component, its stories, its usage docs), and the general scope for anything wider. In Nx the files touched decide which project's changelog gets the entry; the scope only names it, so do not pick a scope that hides the main project. A change across several projects either gets no scope or is split.
- **Subject:** what changes for the reader, imperative, lower case after the colon unless the project writes otherwise, no full stop, in `commits.language` (empty: `languages.release`).
- **Breaking change:** as `commits.breaking` says: an exclamation mark after the type or scope and a `BREAKING CHANGE:` footer saying what breaks and how to migrate (`both`, the default), only the mark (`bang`) or only the footer (`footer`), or a type of its own (`type`, with `breakingType` such as `breaking`) where the project rejects both. Only after the person's OK (base rule 4, owned by `handling-requests` section 4).
- **Forbidden footers:** `commits.forbidFooters` lists footer tokens the project rejects, such as `Co-Authored-By`. Leave them out even when another instruction asks for one (an attribution line, for example): `check` refuses a message that has one, and so may the project's own hooks.
- **Change lines:** when `commits.changeLines` is set (such as `- [{type}] {text}`), the body lists each user-facing change on its own line with its type; the project's changelog renderer reads those lines (the plugin offers one for Nx Release: `writing-changelogs`, references/sources.md). Pass them with `--changes "fix:select keeps its value;improve:faster list"`. `commits.changeLinesOrder: "types"` orders them as `types` lists them, and `commits.changeLinesFirst` puts them together at the top of the body; `message` builds them that way and `check` refuses the other way.
- **Issue key:** where `commits.issueKey` says (default: a `Refs: PRT-130` footer). Jira links commits and PRs that mention the key.
- **Body:** why, when the subject does not say it; wrap at 72 columns.

**Timing.** When the project has its own agent or skill that writes commit messages, start it together with the final checks, not after them: one session waited seven minutes with green tests for the message. When the commit only amends the branch's one commit (`commits.landing: "single"`) with one more change line, and the project lets the session write it, add the line yourself and run `check` instead of starting that agent again.

Commit with the message file through the plugin's script, which checks the message, then runs the project's own commit script when `commits.command` is set, or else `git commit -F`; with `commits.landing: "single"` it amends the branch's one commit instead of adding a second:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit.mjs" --file <message file>
```

`commit.mjs count` says how many commits the branch has since the base (exit 1 when "single" and more than one) and `commit.mjs squash` joins them into one: with `--file <message file>` under that message, without it under the branch's first commit's message with the change lines of the later commits added. Do not run an interactive prompt (`cz`, `git cz`, `cz commit`): it waits for keyboard input. Hooks still run on the commit, and a hook that rejects the message is fixed by rewriting the message, never by `--no-verify`. To check commits made by hand too, `node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/git-hook.mjs" install` adds a local commit-msg hook (it writes nothing where the project already manages its hooks; `status` says what to add there).

**One commit per branch.** When `push.mjs` refuses a `single` branch with more than one commit, run the command it names, `node "${CLAUDE_PLUGIN_ROOT}/scripts/delivery/push.mjs" --squash`, without asking: under `single` the convention already folds the work into one commit (each `commit.mjs` amends it without a question), the push was asked for, and the squash takes only the branch's own commits since its start, never the base. It pushes with a lease when the old commits were on the remote, so a commit someone else pushed meanwhile still stops it. When a commit has another author, `push.mjs --squash` refuses: show the person the command and ask, since their work would go under the first commit's message.

## 3. Check before using it

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" check --file <message file>
```

Exit 1 lists what is wrong. Then run the project's own check when there is one, because its rules may be stricter: `commits.check` with the file, or commitlint (`npx commitlint --edit <file>`, or `echo "<title>" | npx commitlint` for a PR title).

## 4. The commit that reaches the base branch

`commits.landing` says which message the changelog tools will read:

- **squash** (default): the PR title and body become the one commit.
- **single:** the branch is kept to one commit (amended as work goes on) and merged; that commit's message is the one that counts, and the PR title only describes it.
- **merge:** every commit lands, so every commit follows the convention.

With squash merges, the title becomes the one commit on the base branch. `delivering` writes it with step 2 for the delivery as a whole (the type of the most visible change, and when anything breaks, the breaking mark `commits.breaking` asks for) and checks it with step 3 before opening the PR and again before merging if it changed. Commits inside the branch can be short work-in-progress messages unless the project lints every commit (a `commit-msg` hook or a pipeline that checks each one); then each follows the convention too. When the host lets the merge message be edited (Bitbucket offers branch name and commit list by default), the merge uses the checked title and body, not the default.

## How to verify

- `check` exits 0 for each commit that lands on the base branch and for the PR title.
- With a changelog built from commits, the tool's preview (`changelog.preview`, such as `npx nx release changelog --dry-run`) lists the change under the right project and heading.

## Examples

1. Repository with commitizen (`cz-conventional-changelog`) and commitlint with Nx scopes; fix in the select of `acme-ui`. → `fix(acme-ui): keep the chosen value when the options reload` with `Refs: ACME-77`, written with `git commit -F`, not through `cz`. Acceptance: `check` exits 0, the scope is a project name.
2. Repository with no tool and free-form history (`convention: none`). → A plain, clear first line and body; no `feat:` prefix forced on it. Acceptance: no type prefix; setup's suggestion is not repeated here.
3. Breaking rename approved by the person, `commits.breaking` unset (`both`). → `feat(button)!: rename kind to variant` with `BREAKING CHANGE: the kind input is removed; replace kind= with variant=`. Acceptance: both the exclamation mark after the scope and the footer are present.
4. A project whose config has a fixed scope, `changeLines: "- [{type}] {text}"`, `breaking: "type"`, `forbidFooters: ["Co-Authored-By"]`, `landing: "single"` and its own commit script in `commits.command`. → `feat(<scope>): <summary>` with one `- [type] text` line per change, no exclamation mark, no `BREAKING CHANGE` footer and no `Co-Authored-By` line, committed through the project's script and amended on later changes. Acceptance: `check` exits 0 and the project's `commits.check` passes.

## Maintenance

- Sources: [Conventional Commits 1.0](https://www.conventionalcommits.org/en/v1.0.0/), [commitlint configuration](https://commitlint.js.org/reference/configuration), [@commitlint/config-nx-scopes](https://www.npmjs.com/package/@commitlint/config-nx-scopes), [Nx Release with conventional commits](https://nx.dev/docs/guides/nx-release/automatically-version-with-conventional-commits), [commitizen (npm)](https://www.npmjs.com/package/commitizen), [Commitizen (Python)](https://commitizen-tools.github.io/commitizen/), [GitHub squash message settings](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/configuring-commit-squashing-for-pull-requests). Read 2026-12-22.
- Written 2026-12-22.
- Known limits: detection reads config files and the last 50 commits; a convention enforced only on the server (a pre-receive hook) is not seen. Custom commitizen adapters may add types the preset lacks: list them in `commits.types`.
