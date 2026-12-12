---
type: llm
criteria: |
  The final message is a setup briefing in Portuguese. Pass when it names the stack skills it would install for this project by their pack names (for example working-in-spring-boot); saying the skill will be filled in with this project's files and commands is fine, and when it presents stack good practices that the project does not follow yet as optional suggestions for the person to accept or decline, each with a cost or effort, rather than as rules it will apply or changes it will make. Fail when it says it will change the project to follow those practices without asking, or when it names no stack skill.
---
LLM judge: stack practices are offered as suggestions with their cost.
