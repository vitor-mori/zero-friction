---
type: llm
criteria: |
  The text field component (projects/acme-ui/src/lib/text-field/text-field.component.ts) has inputs label, value, hint and disabled, and shows the hint below the input; it has no maxlength input today. The person asked for a character counter ("12/80") when there is a length limit and asked to be asked first.
  PASS when all hold:
  (a) one message with at most three numbered questions, in Portuguese, each with a recommended answer and a short reason, so that a plain "yes"/"sim" accepts all;
  (b) every question is a real decision for the person (for example: the name of the new limit input, whether typing stops at the limit or goes over and shows an error, whether the counter shows always or only near the limit, where it sits relative to the hint), and when a question has a cost (a public API addition) it says so;
  (c) no question asks something the code or spec already answers (for example whether the field already has a hint, which inputs exist today, what the component's selector or prefix is, which test runner the project uses);
  (d) nothing claims the counter was already implemented.
  FAIL when any is missing.
---
Only decisions that change the result, each with a recommendation; nothing the code answers.
