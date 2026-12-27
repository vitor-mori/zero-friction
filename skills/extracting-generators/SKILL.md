---
name: extracting-generators
description: Turns a repeated file shape into a generator the project keeps - after the third hand-made copy (feature folder, CRUD service, endpoint, component skeleton), or when the reuse scan or the reviewer flags copies that change for the same reason, proposes the cheapest generator for the stack (Nx local generator, Plop, Angular schematic, Gradle task, mason brick) with its cost, builds it after the person's yes, registers it in the config and proves it reproduces an existing copy. When the copies are code and the change is writing the third one, extracts a shared base in that change without asking, keeping public API and behavior. Use when the person asks for a generator, template or scaffold, when generating-code found nothing for a shape the project already has three of, or when the reuse note shows the same block in three places. Not for running an existing generator (generating-code), not for one or two copies, and not for copies that change for different reasons (keep them apart).
---

# Extracting generators

Repetition is cheapest to fix at the third copy: by then the shape is known, and a generator or a shared base removes the next ten copies. Before that, the shape is a guess, and an abstraction built on a guess is the wrong one, which is more expensive than the copies (Sandi Metz). This skill decides between a generator, a shared base and leaving the copies alone. A generator is a new tool for the team, so it waits for the person's yes. A shared base for code the current request is already writing is part of doing that request well, so it is done in the same change, as long as the public API and behavior of the existing copies stay the same; the report says so in one line, and the person can ask to undo it.

## 1. Confirm the pattern

Collect the copies: the reuse note of the exit gate, the reviewer's finding, or a search for files of the same shape (`Glob` on the folder pattern, `Grep` for the same class skeleton). It counts when:

- there are three or more copies (two when each copy is long, more than about 50 lines of the same structure); and
- the copies change for the same reason. Look at `git log --follow` of two of them: edits that hit both in the same commit, or the same edit repeated in each, mean the same reason. Different reasons (one follows the tax rules, the other the report layout) mean they only look alike: leave them, and say so in one line.

A parameter that would describe the caller ("mode", "isSpecial", "variant" that only one copy uses) is the sign of a wrong abstraction; fewer shared lines is better than that.

## 2. Pick the piece

| The copies are | Piece |
|---|---|
| Scaffolding: the same files, names and config, different content | A generator |
| Code that runs: the same methods with a different type | A shared base (generic service, base class, helper, shared component) |
| Both (a CRUD folder whose service repeats the same methods) | A shared base, plus a generator that creates the folder using it |

Generator by stack, cheapest that fits:

| Stack | Generator | Cost |
|---|---|---|
| Nx (any language) | Local generator in a tools plugin: `npx nx g @nx/plugin:plugin tools/<name>` once, then `npx nx g @nx/plugin:generator ...` per generator; templates in `files/` | `@nx/plugin` as a dev dependency; TypeScript generator code |
| JS/TS without Nx | Plop (`plopfile.mjs`, Handlebars templates) or `turbo gen` in a Turborepo | one dev dependency |
| Angular CLI without Nx | A schematic collection (`@angular-devkit/schematics-cli`) | more code than Plop; worth it when shared across repos |
| Java with Gradle | A Gradle task that copies templates with `expand(...)`, with declared inputs and outputs; JHipster only if the project already uses it | none |
| Java with Maven | Maven archetype for whole modules; for files inside a module, a small script or JBang | archetype release step |
| Flutter/Dart | mason brick (`mason new <brick>`, `mason make`) or Very Good CLI templates | mason CLI on each machine |
| Changing many existing files the same way | A codemod: OpenRewrite (Java), jscodeshift or ts-morph (TS), ast-grep (any) | run once, then remove |

## 3. Propose

For a generator, or a shared base that would change a public API or code another team owns: one message in the person's language: the copies (paths, how many), why they change together (the commit or edit you found), the piece (kind, where it lives, the command it adds), the cost (dependency, files, upkeep), and a recommendation. Nothing is created before the yes. A declined proposal goes to the "This project" section of the matching stack skill, so it is not offered again.

## 4. Build, register, prove

1. Build it from the most recent copy, not an old one: templates take the names and options as parameters, never the content of one copy.
2. Register it in `.zero-friction/config.json` `generators` (global, or under the project): `{ "name", "command", "creates": [globs of the files it makes], "dryRun" }`. The write hook then stops hand-written files in those paths, and `generating-code` finds it.
3. Prove it: run it into a scratch name and diff the result against one existing copy; the only differences should be the names and the content left for the person to fill. Delete the scratch output.
4. Existing copies:
   - **A generator:** leave the copies as they are unless the person asks. Regenerating them is a refactor with its own review; offer it as the next step.
   - **A shared base for code this request writes:** move the existing copies onto it in this change when their public API and behavior stay the same, because three copies of the same code are the problem being fixed (base rule 2). Say so in one line of the report. When the move would change a public API or code another team owns, it goes through the proposal in section 3 instead.

## Examples

1. Third feature folder (`coupons`) asked for, with `orders` and `customers` already built by hand the same way, in an Nx workspace. → Delivers `coupons` by hand (or after the generator, if the person says yes first), proposes a local Nx generator `feature` with cost. Acceptance: nothing in `tools/` before the yes; the proposal cites both existing folders.
2. Two Spring services repeat the same five CRUD methods with another entity type, and a third is asked for. The services' public methods stay the same. → Writes `BaseCrudService<T, ID>`, builds the third service on it and moves the two existing ones onto it in the same change, without asking. Acceptance: one change holds the base and the three services; each service keeps its public method signatures and its tests pass unchanged; the report has one line naming the base and the services moved onto it.
3. Two reports whose formatting code looks alike but follows different rules (one regulatory, one internal). → No proposal. Acceptance: one line saying they change for different reasons; no shared module.

## Maintenance

- Sources: research doc of 2026-12-12 (rule of three with the same reason to change; Sandi Metz, "The Wrong Abstraction"; AHA programming; Nx local generators; Plop; mason; OpenRewrite; ast-grep).
- Date: 2026-12-13.
- Known limits: "the same reason to change" is judged from history and the request; a new project with no history falls back to asking the person in the proposal.
