# 0001 — Campos de frontmatter em skills e agentes

- Data: 2027-01-01
- Status: aceita
- Versão: 0.51.0

## Contexto

O Vitor pediu para ver se valia configurar modelo e esforço (e outros campos que o Claude Code aceita no frontmatter) nas skills e agentes do zero-friction e nos que ele gera nos projetos. A documentação do Claude Code, lida em 2027-01-01 ([skills](https://code.claude.com/docs/en/skills), [subagentes](https://code.claude.com/docs/en/sub-agents), sem data na página), diz:

- **Skill:** `effort` vale "para o resto do turno atual" e passa por cima do esforço da sessão, também quando o Claude carrega a skill sozinho; `model` só vale quando a pessoa roda `/nome` ("quando o Claude roda a skill, a sessão mantém o modelo"); `paths` deixa a skill fora da listagem até a sessão ler ou editar um arquivo que casa com os globs (confirmado também numa cópia do código do carregador, sem data); `allowed-tools` libera ferramentas sem pedir enquanto a skill roda, com `${CLAUDE_PLUGIN_ROOT}` substituído nas regras de Bash de skill de plugin; `context: fork` roda a skill num subagente, e aí `effort` e `model` valem só para ele.
- **Agente:** aceita `model` (apelido, id completo ou `inherit`), `effort`, `maxTurns`, `skills`, `memory`, `color`, `omitClaudeMd`, `background`, `isolation`. Em agente de plugin, `hooks`, `mcpServers`, `permissionMode` e `initialPrompt` são ignorados. O `model` passado na chamada vence o do arquivo, e `CLAUDE_CODE_SUBAGENT_MODEL` com `..._FORCE=1` vence tudo.
- Codex e Gemini CLI leem `name` e `description`; o padrão Agent Skills aceita também `license`, `compatibility`, `metadata` e `allowed-tools`. O resto é ignorado ou varia por ferramenta.

## Decisão

| Peça | Campos | Por quê |
|---|---|---|
| `researcher` | `model: sonnet`, `effort: medium`, `maxTurns: 30`, `omitClaudeMd: true`, `color` | Ler e resumir páginas pede menos que a sessão, e é o agente que mais lê; o teto de turnos segura laço de busca; o CLAUDE.md do projeto não ajuda a pesquisar na web e pesa (o do Zero tem a lista inteira do RTK). Quem chama passa `model: opus` numa comparação difícil |
| `implementer`, `reviewer` | só `color` | Profundidade de implementação e de revisão é escolha da pessoa pela sessão; fixar esforço aqui tiraria essa escolha |
| Skills do plugin | sem `effort` e sem `model`; `allowed-tools` só com os scripts que apenas leem em `setting-up-projects` e `checking-health` | `effort` numa skill que o Claude carrega no meio do turno mudaria o resto do turno (uma mensagem de commit em `low` baixaria o esforço de todo o trabalho que vem depois); `model` nem vale quando o Claude carrega. Os scripts de leitura rodam sem pedir aprovação a cada chamada |
| Pacotes de stack instalados | `paths` com os globs do pacote e os arquivos de detecção | A skill aparece na listagem quando um arquivo da stack é tocado, e some num monorepo onde aquela stack não está em uso; a listagem já estourou antes (0.38.0) |
| Pacotes de domínio | sem `paths` | São preocupações (segurança, custo) que o pedido nomeia antes de abrir arquivo; esconder tiraria o gatilho |
| Skills que o setup escreve do zero | `paths` e, como o resto, sem `effort`/`model` | Mesmo motivo dos pacotes de stack |
| `lint-skill.mjs` | avisa chave desconhecida, `effort`/`model` em skill sem `context: fork` e campos ignorados em agente de plugin; barra valor inválido de `effort`, `model` e `maxTurns` | O Claude Code ignora chave errada sem erro, então `allowed_tools` no lugar de `allowed-tools` passaria despercebido |

## Alternativas

- **`effort: high` em skills de planejamento e revisão:** descartada porque vale para o resto do turno e passaria por cima de quem roda a sessão em `max` ou `low` por escolha.
- **`context: fork` em `checking-health`:** adiada; mudaria como a skill conversa com a pessoa (ela propõe correções e espera o sim), e sem Claude Code autenticado aqui não dá para medir o efeito.
- **`memory` nos agentes:** descartada; notas do projeto vão para arquivos do projeto que todo agente lê (spec, skill, AGENTS.md), não para uma memória só do Claude.
- **`paths` em todas as skills:** descartada; as do plugin disparam por intenção ("abre o PR"), não por arquivo.

## Consequências

- O `researcher` gasta menos e roda mais rápido; uma pesquisa difícil pede `opus` explicitamente.
- Cópias antigas de pacote de stack ficam desatualizadas (o marcador ganhou `format: 2`), e `install-stack-skills.mjs --update` põe o `paths` mantendo "This project".
- Limitação: o efeito de `paths` e de `allowed-tools` foi lido na documentação e numa cópia do código, não medido numa sessão real do Claude Code (não há CLI autenticada neste ambiente). Se uma skill de stack deixar de aparecer quando devia, tirar o `paths` do pacote é uma linha em `packPaths`.
