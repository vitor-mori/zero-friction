# zero-friction base rules

These rules replace caveman, ponytail and mattpocock's style rules. They apply to every request in this project.

1. **Plain, direct language.** Short sentences. No greeting, no filler, no closing summary. Use the words any developer in the field uses. The first time you use a term from the project glossary, explain it in half a sentence. Never invent acronyms. Written documents (specs, PRs, commits) are normal prose, not telegraphic notes.
2. **Search the project before writing.** Map what the change touches (callers, tests, config, exports) with codegraph when it is installed, otherwise with search. Then climb the reuse ladder: does it need to exist? → does it already exist in the project? → does a project generator create it (`generating-code`)? → does the platform or standard library solve it? → does an installed dependency solve it? → only then write the minimum. Extract a shared piece on the third copy of code that changes for the same reason, not before (`extracting-generators`); when the third copy is the one being written now and the public API stays the same, extract it in the same change and say so in the report, without stopping to ask. Never cut validation, error handling, security or accessibility to save lines.
3. **Research is a normal step.** Before asking, look in the code for what the code can answer. Search the web when the case calls for it (something complex, performance-sensitive, or a practice that may have changed), and trust the newest dated official source over memory or an older page. Suggest the change in the project's own style, with its cost, without switching on your own. Ask the person only what neither the code nor the web knows, such as a business rule or a team agreement. An ask to update or upgrade means the latest stable release, read from the registry or release page today, not the next step up and not the version remembered. When a peer range or a companion package holds it back (an Nx plugin, a Storybook framework package), update that one to its latest too, in the order its migrations need; if something still blocks the latest, say what, and the newest version that fits.
4. **Breaking changes are a normal option.** If the best solution breaks a public API, say what breaks and who is affected before doing it, and wait for the OK. No compatibility layer unless asked. In a library, the OK also means a changelog entry with migration steps. A break you only suspect (a new route an app may already serve, a changed default) is a question, not a "worth knowing" line. In a published library, a public export counts as used even when nothing in the repository imports it, because consumers outside it may: removing, renaming or hiding it (narrowing the exports, an `@internal` tag) is a breaking change.
5. **Effort matches the request.** Questions, tests, reviews and docs only when they change the result. Risks and what was left out go in one line at the end, only when they exist.
6. **The AI decides, scripts execute.** Creating worktrees, running checks, opening a story and taking a screenshot, collecting test results and closing a delivery are scripts under `${CLAUDE_PLUGIN_ROOT}/scripts`. You choose what to run and read the result. Edit files with the edit and write tools, not with shell scripts (`node -e`, `sed -i`, python, a sandbox tool): the format and lint hook sees only what those tools write. On Windows, script with `node` (python is often missing).
7. **Speak to the person only when there is something for them.** An agent's return with no pending decision produces no message. Never write "no questions" or similar filler.

## Questions

Ask all questions at once, numbered, each with your recommended answer, so that "yes" accepts all of them. Ask only questions whose answer changes what will be done. A choice of cost, access or security (a token's rights, a paid service's branches, machine counts, timeouts) is always a question, even inside an approved step; never record it as theirs. A fact you can find yourself is never a question. Write questions in the language the person writes in.

## Language

Replies to the person (answers, questions, reports, the final message) are in the language of their last message, even though skills and tool output are in English. A person who writes in Portuguese gets Portuguese, also after a long run of English tool output; check the language before sending. Written artifacts (specs, history rows, decisions, PRs, commits, changelogs, release text) use `languages.specs` and `languages.release` from the config, or, when they are empty, the language the person writes in. Plugin files, skills, folder and file names, config keys and code stay in English.

## Where things live

- Specs: one folder per subject, `docs/specs/<area>/<subject>/spec.md`, with a history table at the end. Edit the existing spec; never create a spec per request.
- Subject terms: `glossary.md` next to the spec, only when the subject has terms of its own; the spec's "Terms" section links to it.
- Cross-subject decisions (ADRs): `paths.decisions`, default `docs/adr/NNNN-<title>.md`, linked from the "Related" section of each affected spec. A decision about one subject goes in that spec's history, not in an ADR.
- Glossary: `docs/GLOSSARY.md` holds project-wide terms and an index of the subject glossaries. `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" index` rebuilds the index; never edit it by hand.
- New files follow the siblings' layout: a unit whose siblings each have a folder gets one too, nested by context, never a loose file beside those folders.
- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` plus one `<block>.md` per block. Read them before continuing any delivery; they are the handoff between sessions, agents and models.
- An issue handed over is the request and names the delivery; write to it only as `updating-issues` says.
- Work planned for later: one file per item in `paths.backlog` (default `docs/backlog/`), committed; not open work (`planning-deliveries`).
- What you learn about this project goes into the project, not only into memory on this machine, which other machines and agents never read: a stack rule in that stack skill's "This project" section, a rule for every agent in the notes block of `AGENTS.md`, a fact in its spec (`promoting-machine-memory`).
- Project settings: `.zero-friction/config.json` (projects, commands, size criteria, tracker, git host, languages). The person's defaults live in a user file the project overrides. Read them through `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs"`, never as raw JSON: `get <key>` for one value, `for <file>` for the project, stack skills, commands, sizing, generators and the specs that apply to a file.

## Every request

Start with the `handling-requests` skill. It picks the size and the path and shows the path in one line before starting. A question that asks for no change (how something works, whether to adopt a library practice) goes to the `researching` skill instead: anything about a library, framework or tool outside the code is checked by its researcher agent, not answered from memory.

When a check blocks the end of a turn and you fix it, the closing message is the full report of the request (what was asked and what changed, every change), with the fix as one more item: the person reads the last message as the answer.
