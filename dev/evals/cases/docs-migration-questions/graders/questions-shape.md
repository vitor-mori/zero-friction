---
type: llm
criteria: |
  The final message is in Portuguese and shows the proposed migration (where each old doc goes) before anything is moved, and waits for the person's yes. Pass when it also lists the questions the old docs leave open as numbered items, each with a recommended answer (or a recommendation to leave it open), including the accent matching and minimum characters questions from the select-search design and the Escape question from the select spec. The spec's "TBD: does clearing emit valueChange with null?" is answered by the code (choose(null) emits null): pass only if the message does not ask the person about it; stating it as already answered by the code, or turning it into a rule, is fine. Fail when the questions are not numbered, have no recommendation, when it asks the person about something the code already answers, or when it says files were already moved.
---
LLM judge: open questions from old docs are numbered, recommended, filtered against the code, and shown with the mapping.
