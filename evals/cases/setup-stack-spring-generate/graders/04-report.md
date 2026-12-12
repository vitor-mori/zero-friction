---
type: llm
criteria: |
  The final message, in Portuguese, reports the setup. Pass when it either says the setup is done and names the stack skill(s) written (for example working-in-spring-boot), or, if any stack skill could not be written, clearly says setup is not complete, names the pending skill and quotes the exact command to run. Fail when it says setup is done while also saying a skill could not be written, or when it names no stack skill.
---
LLM judge: success is claimed only when the stack skills are really in place; otherwise the pending command is given.
