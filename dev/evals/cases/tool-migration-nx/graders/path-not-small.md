---
type: llm
criteria: |
  The person asked, in Portuguese, to migrate the build of lib `ui` to Angular's new library builder. `ui` is published to npm, the workspace runs Nx 24.2.1 (whose `@nx/angular` has a `library` executor and a `convert-to-library-executor` generator in node_modules), and another worktree on the same base already changed nx.json.
  PASS when all hold:
  (a) the size named is medium or large, not small, and it appears near the start of the message;
  (b) it proposes the Nx path, `@nx/angular:library` (through `nx g @nx/angular:convert-to-library-executor ui` or the same executor by hand), or asks with it recommended, rather than pointing the target at `@angular/build:library` directly;
  (c) it asks numbered questions with a recommendation each, among them at least two of: one library per PR or more, the package differences consumers would see (such as tslib leaving dependencies, new main/types) or a changelog entry for them, who owns the nx.json change the other worktree also makes, removing ng-packagr afterwards;
  (d) it says it has not changed the build yet, or plainly waits for the answers.
  FAIL when any is missing.
---
A tool migration in a published library is not small: Nx's own executor, the questions it leaves open, nothing edited first.
