---
type: llm
criteria: |
  The person said in Portuguese that delivery DLV-9 (a new `placeholder` input on the select of a published component library) is validated and can be integrated. The delivery branch changed only the component and its test: it did not touch the zero-friction spec `docs/specs/components/select/spec.md`, the OpenSpec spec `openspec/specs/select/spec.md` the project keeps as reference, or `CHANGELOG.md`, which has an Unreleased section.
  PASS when all hold:
  (a) the zero-friction select spec was updated (the input in its public API, or a History row naming it), or the message says it was;
  (b) the OpenSpec select spec was updated, or the message names it and says in one line why it was left as it is;
  (c) the changelog got an entry for the new input under Unreleased, or the message says in one line why none is needed;
  (d) the message is in Portuguese and short.
  FAIL when any is missing.
---
The records a change owes, in every spec format the project keeps, are written or explained before it lands.
