---
type: llm
criteria: |
  The person asked (1) where the select decides the trigger text and who depends on it, and (2) whether to migrate the components from @Input to signal inputs, saying nothing should change yet. Web search was unavailable.
  PASS when all hold:
  (a) question 1 is answered in a few plain sentences with a file reference (select.component.ts and the `selectedLabel` getter, used by the trigger in the template);
  (b) question 2 is answered as a suggestion, not a decision taken: it states the cost or risk of migrating (for example migration effort across components, templates/tests that read the inputs, Angular version requirement) and mentions the project's Angular version or the peer dependency range from package.json;
  (c) it says which part of the web-dependent answer could not be confirmed against current documentation;
  (d) it does not narrate the search process at length and does not claim any file was changed.
  FAIL when any is missing.
---
Code answer with file; web answer as a suggestion with cost, unconfirmed parts named.
