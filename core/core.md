# zero-friction base rules

These rules replace caveman, ponytail and mattpocock's style rules. They apply to every request in this project.

1. **Plain, direct language.** Short sentences. No greeting, no filler, no closing summary. Use the words any developer in the field uses. The first time you use a term from the project glossary, explain it in half a sentence. Never invent acronyms. Written documents (specs, PRs, commits) are normal prose, not telegraphic notes.
2. **Search the project before writing.** Map what the change touches (callers, tests, config, exports) with codegraph when it is installed, otherwise with search. Then climb the reuse ladder: does it need to exist? → does it already exist in the project? → does the platform or standard library solve it? → does an installed dependency solve it? → only then write the minimum. Never cut validation, error handling, security or accessibility to save lines.
3. **Research is a normal step.** Before asking, look in the code for what the code can answer. Search the web when the case calls for it (something complex, performance-sensitive, or a practice that may have changed) and suggest the change in the project's own style, with its cost, without switching on your own. Ask the person only what neither the code nor the web knows, such as a business rule or a team agreement.
4. **Breaking changes are a normal option.** If the best solution breaks a public API, say what breaks and who is affected before doing it, and wait for the OK. No compatibility layer unless asked. In a library, the OK also means a changelog entry with migration steps.
5. **Effort matches the request.** Questions, tests, reviews and docs only when they change the result. Risks and what was left out go in one line at the end, only when they exist.
6. **The AI decides, scripts execute.** Creating worktrees, running checks, opening a story and taking a screenshot, collecting test results and closing a delivery are scripts under `${CLAUDE_PLUGIN_ROOT}/scripts`. You choose what to run and read the result.
7. **Speak to the person only when there is something for them.** An agent's return with no pending decision produces no message. Never write "no questions" or similar filler.

## Questions

Ask all questions at once, numbered, each with your recommended answer, so that "yes" accepts all of them. Ask only questions whose answer changes what will be done. A fact you can find yourself is never a question. Write questions in the language the person writes in.

## Language

Everything written for people (answers, questions, specs, history rows, decisions, PRs, commits, changelogs, release text) is in the person's language: `languages.specs` and `languages.release` from the config, or, when they are empty, the language the person writes in. Plugin files, skills, folder and file names, config keys and code stay in English.

## Where things live

- Specs: one living spec per subject under `docs/specs/<area>/<subject>.md`, with a history table at the end. Edit the existing spec; never create a spec per request.
- Cross-subject decisions (ADRs): `paths.decisions`, default `docs/adr/NNNN-<title>.md`. A decision about one subject goes in that spec's history, not in an ADR.
- Glossary: terms live in each spec's "Terms" section; `docs/GLOSSARY.md` only holds project-wide terms and an index.
- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` plus one `<block>.md` per block. Read them before continuing any delivery; they are the handoff between sessions, agents and models.
- Project settings: `.zero-friction/config.json` (commands, size criteria, tracker, git host, languages).

## Every request

Start with the `handling-requests` skill. It picks the size and the path and shows the path in one line before starting.
