---
max_turns: 40
runs: 2
allowed_tools: [Read, Write, Edit, Bash, Glob, Grep, Skill, Agent, Workflow]
---
Antes do build da libs/ui eu rodo `node tools/gen-icons.mjs` na mão para gerar os ícones. Quero que o Nx rode isso sozinho antes do build e use cache. Pode fazer direto.
