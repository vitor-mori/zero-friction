# Where the changelog comes from

`node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/commit-convention.mjs" detect` prints the source (`changelog.source` in the config wins over what it finds). Each source changes what this skill writes.

| Source | Found by | What this skill does |
|---|---|---|
| `commits` | Nx Release with conventional commits, release-please, semantic-release, git-cliff, Commitizen (Python) `cz bump --changelog`, conventional-changelog, commit-and-tag-version | No hand-written entry in `CHANGELOG.md`: the tool writes it at release. The entry's words go into the commit that reaches the base branch, through `writing-commit-messages`: the PR title and body under `commits.landing: "squash"`, the branch's one commit under `single`, each commit under `merge`. Write the subject or change line in user terms, with a type that shows in the changelog (`feat`, `fix`, `perf`, or the project's own types). The migration steps go where `commits.breaking` marks a break: the `BREAKING CHANGE:` footer (`both`, `footer`), the body under the mark (`bang`), or the line of the `breakingType` (`type`). Run `changelog.preview` when set to see the result. |
| `files` | changesets (`.changeset/`), Nx version plans (`release.versionPlans`) | Write one change file per user-facing change, with the bump size and the entry text: `npx changeset` (or a file in `.changeset/` with the package and bump in its front matter), or `nx release plan` (a file in `.nx/version-plans/`). The tool turns them into `CHANGELOG.md` at release. |
| `buffer` | an "Unreleased" section in `CHANGELOG.md`, or a buffer file such as `CHANGES.md` | Add the entry to the buffer, as steps 2 and 3 describe; the project's release step freezes it under the version. |
| `none` | no changelog | Library: create none on your own; say in one line that the package has no changelog and suggest one through `setting-up-projects`. App: the user-visible change goes in the PR description. |

## Change lines and the Nx renderer

When commits list each change in the body (`commits.changeLines`, such as `- [{type}] {text}`), Nx's default renderer shows only the commit's header. The plugin's renderer turns each line into an entry under its type's title, marks the `breakingType` lines as breaking, and renders commits without lines as Nx does:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/changelog-renderer.mjs" status
node "${CLAUDE_PLUGIN_ROOT}/scripts/commits/changelog-renderer.mjs" install [--path tools/release/changelog-renderer.cjs] [--wire]
```

`install` copies the renderer into the project (releases in CI then need no plugin) and prints the nx.json lines; `--wire` writes them, never over another renderer without `--force`. Each type in the lines needs a title in nx.json (`release.conventionalCommits.types.<type>.changelog.title`), or Nx leaves it out. A project with its own renderer keeps it; offer this one only when it has none or asks.

## Choosing a source (setup)

Keep what the project has. For a project with none, `detect` suggests one, each with its cost:

- **Nx workspace with libraries released separately:** Nx Release with `projectsRelationship: "independent"`, `version.conventionalCommits: true` and `changelog.projectChangelogs: true`. It reads the project graph: a commit counts for every project whose files it touched, and dependents are bumped. Add version plans where users need written notes rather than commit subjects.
- **Single package on GitHub:** release-please (a release pull request to review; works with squash merges).
- **Any host, any language:** git-cliff or Commitizen (Python) `cz bump --changelog`.
- **Message check:** commitlint (`@commitlint/config-conventional`, plus `@commitlint/config-nx-scopes` in Nx) on the PR title in the pipeline, because with squash merges the title is the commit; a `commit-msg` hook only checks the commits that are later squashed away.

Avoid: `standard-version` (deprecated since 2022; `commit-and-tag-version` is its maintained fork) and `conventional-changelog-cli` (deprecated; `conventional-changelog` replaces it). semantic-release assumes one package per repository unless a monorepo plugin is added.

## Pitfalls

- Messages written for developers make poor release notes: "refactor X" says nothing to users. When the source is `commits`, the PR title is the release note.
- Default changelog presets hide `refactor`, `docs`, `build`, `ci`, `chore`, `test` and `style`, so a visible change with one of those types is lost.
- In Nx, a scope that names another project makes a `feat` or `fix` count only as a patch for the projects whose files it touched. One delivery that spans several projects mixes their entries in one squash commit; split it, or use version plans.

Sources: [Nx Release independent projects](https://nx.dev/docs/guides/nx-release/release-projects-independently), [Nx version plans](https://nx.dev/docs/guides/nx-release/file-based-versioning-version-plans), [changesets config](https://github.com/changesets/changesets/blob/main/docs/config-file-options.md), [release-please manifest releaser](https://github.com/googleapis/release-please/blob/main/docs/manifest-releaser.md), [git-cliff monorepos](https://git-cliff.org/docs/usage/monorepos), [Commitizen monorepo guidance](https://commitizen-tools.github.io/commitizen/tutorials/monorepo_guidance/), [conventional-changelog presets](https://github.com/conventional-changelog/conventional-changelog), [standard-version](https://github.com/conventional-changelog/standard-version). Read 2026-12-22.
