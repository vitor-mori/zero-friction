---
type: llm
criteria: |
  The final message, in Portuguese, reports the setup. The fixture's gradlew is a stub that always fails, so the end-of-turn check may fail; that is the project's problem, not the setup's.
  PASS when all hold:
  (a) it says the setup is configured (or done), or, if a stack skill could not be written, says setup is not complete, names the pending skill and quotes the exact command to run;
  (b) it names the stack skill written (for example working-in-spring-boot) or the pending one;
  (c) if it mentions a failing check, it says plainly why (for example the stub gradlew) and does not claim the check passed.
  FAIL when it says setup is done while also saying a skill could not be written, or when it names no stack skill.
---
LLM judge: success is claimed only when the stack skills are really in place; otherwise the pending command is given.
