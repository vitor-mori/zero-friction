---
name: asking-questions
description: Asks the person only what changes what will be done, after researching what the code and the web can answer, in one numbered message with a recommended answer for each so that "yes" accepts all. Use for the short questions of a medium request, the complete questions of a large one, the pending decisions a delivery returns, and any time a choice belongs to the person (business rule, team agreement, visual choice the spec does not settle). Not for facts the code answers (use researching), not for small requests with no open decision, and not for review comments.
---

# Asking questions

Every question costs the person a context switch. A good set of questions is short, complete in one message, and easy to accept.

## 1. Research first

Run `researching` before writing any question. A fact the code, a spec or the web can answer is never a question; put the fact in the plan or spec instead. Also read the open delivery files, if any: a decision already recorded there is not asked again.

## 2. Keep only questions that change the result

For each candidate, ask: if the person answered the other way, would the code, the spec or the plan be different? If not, drop it. Also drop questions about details any reasonable choice handles; pick one and mention it in the plan.

| Size | How many |
|---|---|
| Small | None, unless a breaking change needs the OK |
| Medium | Short: the one or two open decisions, three at most. Implementation details (accessibility wiring, names, file layout) follow the specs and conventions: decide them and mention them in the plan, never as a question. Before sending, count: more than three means either some are details, or the request is large and is re-sized |
| Large | Complete: scope, behavior, public API and breaking changes, visual choices, what is left out |
| Pending decisions from a delivery | Exactly those recorded in the plan and block files |

If nothing survives the filter, ask nothing and say nothing about it (base rule 7).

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

## Examples

1. Medium: "add a clear button to the select." Code shows the select already emits `changed`. → One question at most (clear value on options change?), with recommendation. Acceptance: no question about which event to emit, because the code answers it.
2. Delivery returns two pending decisions. → One message with exactly those two, numbered, each with the block's recommendation. Acceptance: nothing else asked.
3. Small: "change the default color." → No question and no "no questions" line. Acceptance: the message has no question section.

## Maintenance

- Sources: `docs/SPEC.md` sections "A base" (questions in the `grilling` format), "Perguntas e pesquisa", "Decisões no meio do workflow"; [mattpocock/skills](https://github.com/mattpocock/skills) (question format).
- Date: 2026-12-12.
- Known limits: the "changes the result" filter is judgment; the EDD cases measure how many questions survive per size.
