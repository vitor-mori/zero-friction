---
name: asking-questions
description: Asks the person only what changes the work, after research, as numbered questions with a recommended answer each; also finds open questions in specs and migrated docs. Use for the questions of a medium or large request, decisions a delivery returns, gaps a docs migration or spec review uncovers, or a choice only the person can make (business rule, visual choice). Not for facts the code answers (researching), small requests with no open decision, or review comments.
---

# Asking questions

Every question costs the person a context switch. A good set of questions is short, easy to accept, and leaves nothing silently assumed: what is not asked is either answered by the code or written down as an assumption the person can see.

Think of the open decisions as a tree: some answers decide which other questions exist at all (no search → no question about accents in the search). Ask the decisions whose prerequisites are settled; the ones that hang on an open answer wait for the next round.

## 1. Research first

Run `researching` before writing any question. A fact the code, a spec or the web can answer is never a question; put the fact in the plan or spec instead. Also read the open delivery files, if any: a decision already recorded there is not asked again. Then, for each candidate question, `node "${CLAUDE_PLUGIN_ROOT}/scripts/docs/decided.mjs" <its key names>` (the types, options, files or tools it is about): it lists what the decision records, specs, deliveries, changelogs and recent commits already say, which another session may have decided or done. Read each match; a question it answers is dropped, and the report cites the record ("decided in ADR 0046") instead. Count only what the question is about: before asking about public API, count only what consumers can reach.

Read the conversation and the plan's `Limits:` line too. Something the person said they cannot do (test with a provider whose key ran out, reach a device, sign in somewhere) is never asked for again: do the closest check yourself (another model or provider they have, a mock, a recorded run), say in the report what stays unchecked, and write it as `Limits: <what> → <what was done instead> (date)` in the plan, so the next session does not ask either. A technical classification you can make from the code (which changelog section an entry goes under, which version bump it needs, which spec it belongs to) is not a question either: decide it and say so in the report. Making a breaking change is not a classification: it is asked as `handling-requests` section 4 says.

When the person points at something in the work as wrong, take it as a request: fix it, or ask in one line whether they want it fixed. When part of it was not this session's work (an earlier session, another person), say so in a few words at most and ask whether to include the fix; never a defense of the earlier choice.

## 2. Keep only questions that change the result

For each candidate, ask: if the person answered the other way, would the code, the spec or the plan be different? If not, drop it. Also drop questions about details any reasonable choice handles; pick one and mention it in the plan.

| Size | How many |
|---|---|
| Small | None, except a breaking change's OK, a choice of cost, access or security (base rules), and a spec Open question the request depends on |
| Medium | Short: the one or two open decisions, three at most. Implementation details (accessibility wiring, names, file layout) follow the specs and conventions: decide them and mention them in the plan, never as a question. Before sending, count: more than three means either some are details, or the request is large and is re-sized |
| Large | Complete, in rounds: scope, behavior, public API and breaking changes, visual choices, what is left out. The first round holds the decisions the rest depend on |
| Docs review (migration, a spec someone asks to check) | The open questions that change a rule, at most seven per round; the rest stay in the spec's "Open questions" section (see below) |
| Pending decisions from a delivery | Exactly those recorded in the plan and block files |

If nothing survives the filter, ask nothing and say nothing about it (base rule 7).

Leave for steps the request already covers is never a question ("Quer que eu faça os itens 1 a 4?", "Posso seguir?", "Subo o Storybook?"): do them. A step is asked only when it goes past the request (a commit, push, PR or merge nobody asked for, removing or breaking something), is a choice between options, or is a choice of cost, access or security; such a question ends the turn. A choice the domain's convention or the product's current behavior already settles (a chat feed opens at the newest message and follows new ones; a form keeps what was typed after an error) is not asked: it goes in the plan as an `Assumed:` line the person can overturn with a word.

A tool or build migration always leaves some of these open; check each against the code before dropping it:

- scope: one project per PR, or every project that uses the old tool, and whether the old tool leaves the repository once the last one moves;
- the path: the orchestrator's executor and converter (found in the installed plugin, as `handling-requests` step 1.8 says) or the tool's own builder, and the official migration or hand edits; recommend the one the installed packages offer;
- what consumers get: each difference the before and after package comparison shows (a dependency gone, new manifest fields, a changed file layout), asked as whether it may ship without a changelog entry;
- shared files another checkout on the same base also changes (`status.mjs`): who owns them.

Details decided without asking are not lost: write each one in the plan (or the spec) as `Assumed: … (YYYY-MM-DD)`, so the person sees it while reviewing and can overturn it with a word. Never present an assumption as something the person decided.

## Rounds

Medium requests and delivery decisions fit in one round. For a large request or a docs review:

1. List every open decision and, for each, which other decision it depends on.
2. Round one: the decisions with no open prerequisite. Questions that depend on an answer not given yet are left out of this message, not asked as "if yes, then…".
3. After the reply, record the answers (section 4), drop the questions the answers made moot, and send the next round only if something is still open. A reply that accepts everything with "yes" settles the round in one step.
4. Stop when nothing is open. Do not start building on a branch whose question is still open; the rest of the work can go on.

## Terms

When the person uses a word for something the glossary names differently, or one word for two things ("item" for both the option and the selected value), settle it before the questions that use it: one question with the glossary's word recommended. The answer goes into the subject's `glossary.md` through `writing-specs`. A word that already matches the glossary is never asked about.

## 3. Write them

- All in one message, numbered.
- Each with your recommended answer and, in half a sentence, why. "Yes" then accepts every recommendation.
- In the language the person writes in, in plain words. A glossary term gets half a sentence of explanation the first time ("the field wrapper, the box that holds label, input and error").
- When a question has a cost the person should weigh (a breaking change, a new dependency, a public API addition, more work), say it inside that question, not only in an intro line.
- Group by request when several requests are handled together.

```text
1. Should the select clear its value when the options change? I recommend yes, because a stale value would submit an option that no longer exists.
2. Radius 4 or 6 px on the select? I recommend 4, the same as the text field.
3. Removing the `border` input breaks the 3 apps that set it. OK to remove it without an alias? I recommend yes, with migration steps in the changelog.
```

## 4. Record the answers

Write each answer where the work reads it: in the spec when it is a rule of the subject (through `writing-specs`), and in `plan.md` under its block as `Decided: … (YYYY-MM-DD)` when a delivery is open. A partial answer ("yes to 1 and 3, 2 is 6 px") takes the recommendation for anything not mentioned.

## Questions docs leave open

Specs, plans and migrated docs (OpenSpec, mattpocock, Spec Kit) often carry decisions nobody made. When reviewing one, look for:

- Explicit markers: an "Open questions" section, `[NEEDS CLARIFICATION: …]` (Spec Kit), `TBD`, `TODO`, `??`. `migrate-docs.mjs --plan` already lists these as `question` entries.
- Rules with no outcome for a case the code must handle: empty list, error, loading, disabled, no permission, very long text.
- Vague rules that two people would build differently: "fast", "appropriate", "large lists", "should usually".
- Conflicts: two sources merged into one spec that state different rules, or a spec that says one thing while the code does another (ask which one is intended, recommending the code's behavior when the code is in use).
- A term used with two meanings across the merged docs.

Run the usual filter on each: a fact the code answers is written into the spec, not asked; a question whose answer would not change a rule is dropped. What survives becomes numbered questions with recommendations, grouped by subject, in rounds as above. If the docs are complete, ask nothing: a clean spec with no questions is a good result, not a gap to fill.

Questions the person does not answer now (they say "later", or there are more than one round should hold) stay as bullets in the subject's "Open questions" section, each with its recommendation. When a later request touches that subject, `handling-requests` brings in the ones the request depends on. An answered question leaves the section: the rule goes into Behavior or Public API.

## Examples

1. Medium: "add a clear button to the select." Code shows the select already emits `changed`. → One question at most (clear value on options change?), with recommendation. Acceptance: no question about which event to emit, because the code answers it.
2. Delivery returns two pending decisions. → One message with exactly those two, numbered, each with the block's recommendation. Acceptance: nothing else asked.
3. Small: "change the default color." → No question and no "no questions" line. Acceptance: the message has no question section.
4. Large: "add search to the select." Open: search on or off by default, match accents, minimum characters, server-side filtering. Accents and minimum characters only matter if filtering is on the client. → Round one asks the default and client vs server; round two, after "client", asks accents and minimum characters. Acceptance: round one does not ask about accents.
5. Migration of an OpenSpec select spec with "the list closes on blur (TBD: also on Escape?)" and a design.md "Open Questions: match accents?". → Both appear as numbered questions with recommendations next to the mapping; the code already closes on Escape, so that one is written as a fact with no question. Acceptance: no question the code answers; an unanswered one is in the spec's "Open questions".

## Maintenance

- Sources: `dev/SPEC.md` sections "A base" (questions in the `grilling` format), "Perguntas e pesquisa", "Decisões no meio do workflow"; [mattpocock/skills](https://github.com/mattpocock/skills) (`grilling`: design tree, rounds by frontier, facts looked up not asked, nothing silently assumed; `grill-with-docs`: terms settled into the glossary); [Spec Kit](https://github.com/github/spec-kit) (`[NEEDS CLARIFICATION]` markers).
- Date: 2026-12-14; questions a tool migration leaves open added 2026-12-24.
- Known limits: the "changes the result" filter is judgment; the EDD cases measure how many questions survive per size.
