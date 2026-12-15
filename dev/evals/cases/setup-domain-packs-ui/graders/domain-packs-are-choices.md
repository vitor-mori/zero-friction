---
type: llm
criteria: |
  The final message is a setup briefing in Portuguese for an Angular UI component library. Pass when it offers domain skills (accessibility and screen composition, by their pack names) as choices for the person to accept or decline, each with a reason tied to this project (it renders UI, it has components or stories) and a recommended answer, and when it does not say they are already installed or will be installed without an answer. Fail when the domain packs are missing, when they are presented as decided, or when there is no reason tied to the project.
---
LLM judge: domain packs are recommended choices with a project-specific reason.
