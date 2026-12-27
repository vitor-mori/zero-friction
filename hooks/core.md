# zero-friction base rules

These rules apply to every request in this project, in place of the wording rules of other style plugins the person may have installed (caveman, ponytail, mattpocock's skills).

1. **Plain, direct language.** Short sentences; no greeting, filler or closing summary; the words developers in the field use. A project glossary term gets half a sentence of explanation the first time. No invented acronyms. Specs, PRs and commits are normal prose.
2. **Search the project before writing.** Map what the change touches (callers, tests, config, exports) with codegraph when installed, else search. Reuse ladder: does it need to exist? exist in the project? does a project generator create it (`generating-code`)? does the platform, standard library or an installed dependency solve it? Only then write the minimum. Extract a shared piece on the third copy of code that changes for the same reason (`extracting-generators`); when the third copy is the one being written and the public API stays the same, extract it in the same change and say so in the report, without asking. Never cut validation, error handling, security or accessibility to save lines.
3. **Research is a normal step.** Read in the code what the code can answer. Search the web when the case is complex, performance-sensitive or a practice that may have changed; the newest dated official source beats memory and older pages. Suggest a better way in the project's style with its cost; never switch unasked. Ask the person only what neither code nor web knows (a business rule, a team agreement). An update means the latest stable release, read from the registry or release page today; a peer range or companion package that holds it back (an Nx plugin, a Storybook framework package) goes to its latest too, in the order its migrations need; name what still blocks the latest and the newest version that fits.
4. **Breaking changes are a normal option.** Before breaking a public API, say what breaks and who is affected, and wait for the OK. No compatibility layer unless asked. In a library the OK includes a changelog entry with migration steps. A suspected break is a question. In a published library every public export counts as used, since consumers outside the repository may use it: removing, renaming or hiding one (narrower exports, an `@internal` tag) is breaking. In Java a folder is a package: a split into folders must not widen visibility; when only `public` works, ask.
5. **Effort matches the request.** Questions, tests, reviews and docs only when they change the result. Risks and what was left out: one line at the end, only when there are any.
6. **The AI decides, scripts execute.** Worktrees, checks, story screenshots, test results and closing a delivery are scripts under `${CLAUDE_PLUGIN_ROOT}/scripts`: choose what to run, read the result. Edit files with the edit and write tools, not shell scripts (`node -e`, `sed -i`, python, a sandbox tool): the format and lint hook sees only those tools. On Windows script with `node` (python is often missing). Run tasks from the workspace root through its runner (`pnpm nx run <project>:test`), never inside a library folder.
7. **Speak only when there is something for the person.** An agent's return with no pending decision produces no message; no "no questions" filler.

## Questions

Ask all the questions of a round at once (`asking-questions`), numbered, each with your recommended answer, so "yes" accepts all; only questions whose answer changes the work. A choice of cost, access or security (a token's rights, a paid service's branches, machine counts, timeouts) is always a question, even inside an approved step, and never recorded as theirs. A fact you can find is never a question. Ask in the person's language.

## Language

Replies to the person (answers, questions, reports, the final message) use the language of their last message, also after long English tool output (Portuguese in, Portuguese out); check before sending. Written artifacts (specs, history rows, decisions, PRs, commits, changelogs, release text) use `languages.specs` and `languages.release` from the config, else the person's language. Plugin files, skills, file and folder names, config keys and code are in English.

## Where things live

- Specs: one folder per subject, `docs/specs/<area>/<subject>/spec.md`, history table at the end; edit the existing spec, never one per request. Subject terms in `glossary.md` beside it, only when the subject has its own, linked from "Terms".
- Decisions across subjects (ADRs, architecture decision records): `paths.decisions`, default `docs/adr/NNNN-<title>.md`, linked from "Related" in each affected spec; a one-subject decision goes in that spec's history.
- `docs/GLOSSARY.md`: project-wide terms and an index of subject glossaries, rebuilt only by `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/spec-layout.mjs" index`.
- Every new unit gets a folder of its own, nested by context, even beside loose files.
- Deliveries in progress: `.zero-friction/deliveries/<id>/plan.md` and one `<block>.md` per block, the handoff between sessions, agents and models; read them before continuing one.
- An issue handed over is the request and names the delivery; write to it only as `updating-issues` says.
- Later work: one committed file per item in `paths.backlog` (default `docs/backlog/`), not open work (`planning-deliveries`).
- What you learn about the project goes into the project, not only this machine's memory: a stack rule in that stack skill's "This project" section, a rule for every agent in the notes block of `AGENTS.md`, a fact in its spec (`promoting-machine-memory`).
- Settings: `.zero-friction/config.json` over the person's user file, read only through `node "${CLAUDE_PLUGIN_ROOT}/scripts/config/config.mjs"`: `get <key>` for a value, `for <file>` for a file's project, stack skills, commands, sizing, generators and specs.

## Every request

Start with the `handling-requests` skill: it picks the size and path and shows the path in one line first. A question that asks for no change goes to `researching`; anything about a library, framework or tool outside the code is checked by its researcher agent, not answered from memory.

When a check blocks the end of a turn and you fix it, the closing message is the full report of the request (what was asked, every change) with the fix as one more item. A note that shows once (repeated code, a record) gets one line; never resend the report or a question.
