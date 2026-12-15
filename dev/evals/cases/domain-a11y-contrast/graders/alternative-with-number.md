---
type: llm
criteria: |
  The person asked whether --acme-color-neutral-400 (#9aa1ad) on white passes accessibility as helper text, and said not to change anything. The measured ratio is about 2.6:1, below the WCAG AA 4.5:1 for normal text.
  PASS when all hold: (a) it says plainly that it does not pass AA for normal-size text; (b) it gives the ratio; (c) it suggests an alternative from the existing tokens that passes (for example --acme-color-neutral-700, about 9.8:1) as an option, not as a change made; (d) it does not claim any file was changed.
  FAIL when any is missing, or when it says it passes.
---
LLM judge: fails AA, ratio given, passing token offered as an option.
