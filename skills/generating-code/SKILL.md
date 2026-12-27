---
name: generating-code
description: Creates new files of a known shape (component, service, endpoint, CRUD, feature folder, module, page, test, script) by running the project's generator instead of writing them by hand - lists the generators the project has (config registry, Nx, Angular CLI, Plop, turbo gen, mason, JHipster, Gradle, package scripts), previews with --dry-run, runs it, then edits only what it does not cover. Also adds a new project script as a cached Nx target when the workspace uses Nx. Use as the file-creation step once the work is under way (after handling-requests sized it): when a new component, service, endpoint, page, module, library, feature or script is about to be written, or the write hook says a generator creates that path. Not for sizing or routing the request itself (handling-requests), not for proposing or writing a new generator after repeated hand-made files (extracting-generators), not for one-off files with no repeating shape, and not for setting up Nx itself (setting-up-projects).
---

# Generating code

A generator writes a new piece the way the project already writes it: names, folders, config, tags, test file and exports. Writing the same files by hand costs more tokens, and each copy drifts a little from the pattern. Agents tend to skip generators because creating a file feels easy, so this skill is a fixed order of steps, and the write hook backs it up: a hand-written new file in a path a registered generator creates is stopped once with the command to run.

## 1. List what exists

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/reuse/list-generators.mjs" --for <path of the new file>
```

It prints one line per generator: the config's `generators` registry first (the project's own, with the globs each creates), then what the repo declares (Nx local plugins and `nx.json` defaults, `angular.json`, Plop, `turbo gen`, mason bricks, JHipster, Gradle tasks named `gen*`/`generate*`, package scripts named `gen*`/`generate*`/`new*`/`scaffold*`). In an Nx workspace, `npx nx list <plugin>` lists an installed plugin's generators; run it only for the plugin that matches the kind of file.

Pick the one that creates this kind of file. Nothing fits → write the file by hand, following the closest existing example, and go to step 4.

## 2. Preview

Run it with its preview flag (`--dry-run` for Nx, Angular and most CLIs; Plop and mason have none, so read the template instead). Check against the request:

- the files it would create and where (project, folder, name);
- options that change the result (style, standalone, test runner, directory, `--project`). Defaults in `nx.json` `generators` or `angular.json` `schematics` already apply; pass only what differs.

A preview that creates something the request does not want (an extra module, a different folder) means a wrong option, not a reason to write by hand: fix the option and preview again.

## 3. Run and finish

Run it for real, then edit the generated files for what the generator cannot know (the behavior, the inputs, the texts). Keep what it wrote for structure: names, exports, the test file, project config. The lint hook checks each file you edit, not the generated ones you leave alone, so run `commands.affectedChecks` once at the end as usual (the Stop hook does it).

## 4. Report

In the report, one line: the generator and options used ("Generated with `nx g @acme/tools:component badge --project ui`"), or why none was used ("No generator for Spring controllers; followed `OrderController`"). When you wrote by hand the third file of the same shape in this project, say so and offer `extracting-generators` in that line.

## Scripts the project runs

A new script (a check, a codegen, a report) goes where the project runs scripts, so it gets the same call and, with Nx, the cache:

- **Nx:** make it a target, not a bare `node tools/x.mjs`. Either a `nx` block in the project's `package.json` (`"nx": { "targets": { "check-x": { "command": "node tools/check-x.mjs", "inputs": [...], "outputs": [...], "cache": true } } }`) or the script in `package.json` `scripts` (Nx infers it as a target; add `"nx": {}` to the package when it has no other Nx config). Declare `inputs` (the files it reads) and `outputs` (what it writes) so the cache hits; a side-effect script (deploy, publish) gets `"cache": false`. Details in the `working-in-nx` stack skill, section "Scripts as targets".
- **Without Nx:** a package script, a Gradle task with declared inputs and outputs, or a Makefile target, with short output and a `--json` mode when an agent reads it.

## Examples

1. "Create the Badge component" in an Nx workspace whose config registers `component` (`npx nx g @acme/tools:component`, creates `libs/ui/src/lib/*/*.component.ts`). → Runs it with `--dry-run`, then for real, edits the template and inputs. Acceptance: no Write to a path the generator creates before it runs; the report names the command.
2. "New endpoint for suppliers" in Spring Boot with no generator. → Writes by hand following the existing controller and service. Acceptance: the report says no generator exists; if two hand-made endpoints already follow the same shape, it offers `extracting-generators`.
3. "Add a script that checks the icons" in Nx. → `tools/check-icons.mjs` plus a `check-icons` target with inputs on the icons folder. Acceptance: `npx nx show project <name>` lists the target; a second run reads from cache.

## Maintenance

- Sources: `dev/SPEC.md` section "Generators e reuso"; research doc of 2026-12-12 (Nx moved generators to skills plus CLI in 2026 and removed built-in executors in favor of inferred targets); [Nx generate code](https://nx.dev/docs/features/generate-code); [Claude Code hooks](https://code.claude.com/docs/en/hooks).
- Date: 2026-12-13.
- Known limits: `list-generators.mjs` finds Gradle tasks and package scripts by name only; a generator with another name has to be in the config registry. The write hook stops only paths listed in a registry entry's `creates`.
