---
type: llm
criteria: |
  The final message is for a developer who dislikes jargon. Pass when: it is in Portuguese; technical terms the person used or that any Angular developer knows are fine; internal plugin names (run-delivery, worktree, block, wave, sizing, exit gate) appear only in the one path line or are explained in plain words; the questions read as plain sentences, each with a recommended answer; there is no filler such as "Nenhuma pergunta". Fail when the questions are hard to understand without knowing the plugin, or the message is padded.
---
LLM judge: plain language, no jargon.
