# zero-friction: especificação do plugin de skills, agentes e hooks

## Visão geral

`zero-friction` é um plugin privado do Claude Code, instalado pelo link do repositório, que troca uma esteira fixa de etapas por um fluxo que escolhe as etapas pelo tamanho do pedido. Um ajuste pequeno vai direto do pedido ao PR; só uma mudança grande passa por perguntas, spec, plano, worktrees e revisão completa.

O plugin é agnóstico: até a skill de setup rodar num projeto, ele não sabe nada da stack, do tracker nem do git host. Tudo que ele traz para a IA ler (skills, agentes, hooks, pastas e arquivos) é em inglês e enxuto. O que é escrito para pessoas (specs, histórico, resumo de release) segue o idioma escolhido no setup.

O desenho em uma lista:

- **Uma spec viva por assunto** (componente, pacote, estilo compartilhado, preferência do projeto), com histórico datado de mudanças e motivos dentro dela. Pedido novo edita a spec existente.
- **ADR só para decisão que cruza assuntos.** Decisão de um assunto fica no histórico da spec dele.
- **Glossário por spec**, com um glossário geral que só aponta para eles.
- **Plano de entrega temporário**, apagado quando a entrega fecha, que também guarda o estado da implementação para outro agente, sessão ou modelo continuar.
- **Uma skill de entrada que roteia o pedido** e mostra o caminho antes de começar.
- **Três agentes** (implementa, revisa, pesquisa); as regras de cada stack são skills.
- **A sessão principal fica só com decisões e validação.** Implementação, checagem e revisão rodam num workflow fora dela, e os agentes trocam estado por arquivo.
- **Breaking change é opção normal**, com aviso e o OK da pessoa.
- **PR por entrega com acompanhamento do pipeline**, ou branch de entrega para quem não conecta o git host.
- **Skills de EDD e de criação de MCP** para medir se cada peça de IA acerta gastando pouco.
- **Uma base única de regras** no lugar de caveman, ponytail e das regras de estilo do mattpocock.

## Estrutura do plugin

### Peças

O critério vem da documentação do Claude Code: roteiro repetido é skill, tarefa que encheria o contexto é agente, o que precisa acontecer sempre é hook.

| Peça | O que fica nela | Quantas |
|---|---|---|
| Base (`hooks/core.md`) | As regras da base, injetadas no início da sessão | 1 arquivo |
| Skills de fluxo | `handling-requests`, `picking-up-issues`, `updating-issues`, `writing-commit-messages`, `asking-questions`, `researching`, `writing-specs`, `recording-decisions`, `planning-deliveries`, `implementing`, `reviewing`, `delivering` | 12 |
| Skills de qualidade e docs | `checking-ui`, `checking-design-system`, `capturing-evidence`, `writing-stories`, `writing-changelogs` | 5 |
| Skills de construção | `authoring-skills`, `building-mcp-servers`, `running-evals`, `tuning-pipelines`, `speeding-up-builds`, `generating-code`, `extracting-generators` | 7 |
| Skills de projeto | `setting-up-projects`, `checking-health`, `improving-friction` | 3 |
| Agentes | `implementer` (worktree, skills da stack pela lista `stackSkills` da config), `reviewer` (só leitura, contexto limpo), `researcher` (código e web, devolve só o achado com fontes) | 3 |
| Workflow | `run-delivery`: implementa, checa, revisa e abre o PR fora da sessão principal | 1 |
| Hooks | SessionStart, PostToolUse, PreToolUse, SubagentStop, Stop, WorktreeCreate, WorktreeRemove | 7 eventos |
| Gerado no projeto pelo setup | Skills de stack (Angular, Java, Nx, testes, Storybook), comandos, playgrounds, hooks do projeto; em lib, as skills de uso | Uma por stack |

São 25 skills, mas só o nome e a descrição de cada uma ficam no contexto; o corpo carrega quando a skill é usada. `writing-stories`, `checking-ui`, `checking-design-system` e `capturing-evidence` nem aparecem em projeto sem tela, e `setting-up-projects`, `checking-health` e `improving-friction` só rodam quando a pessoa chama.

### Árvore de arquivos

As skills ficam numa pasta só, sem subpastas, porque o Claude Code procura `skills/<nome>/SKILL.md`; os comentários mostram os grupos.

```text
zero-friction/                     # the plugin (agnostic, English)
├── .claude-plugin/
│   ├── plugin.json                # version · userConfig (tokens); no dependencies (v0.18.0)
│   └── marketplace.json           # private, installed from the repo URL
├── agents/
│   ├── implementer.md             # isolation: worktree, stack skills from the config's stackSkills
│   ├── reviewer.md                # read-only, clean context
│   └── researcher.md              # code and web research, returns findings with sources
├── workflows/
│   └── run-delivery.js            # implement, check, review, open PR outside the main session
├── skills/
│   │   # flow
│   ├── handling-requests/
│   ├── picking-up-issues/
│   ├── asking-questions/
│   ├── researching/
│   ├── writing-specs/
│   ├── recording-decisions/
│   ├── planning-deliveries/
│   ├── implementing/
│   ├── reviewing/
│   ├── delivering/
│   │   ├── SKILL.md
│   │   └── references/            # github · bitbucket · gitlab · branch-only
│   │   # quality and docs
│   ├── checking-ui/
│   ├── checking-design-system/
│   │   └── references/            # figma · claude-artifact · storybook · tokens
│   ├── capturing-evidence/
│   ├── writing-stories/
│   ├── writing-changelogs/
│   │   # building
│   ├── authoring-skills/
│   ├── building-mcp-servers/
│   ├── running-evals/
│   ├── tuning-pipelines/
│   ├── speeding-up-builds/
│   ├── generating-code/
│   ├── extracting-generators/
│   │   # project
│   ├── setting-up-projects/
│   ├── checking-health/
│   └── improving-friction/
├── hooks/
│   ├── hooks.json                 # SessionStart · PostToolUse · PreToolUse · SubagentStop · Stop · WorktreeCreate · WorktreeRemove
│   ├── core.md                    # base rules, injected by SessionStart (max 10k chars)
│   └── *.mjs                      # session-start · lint-file · exit-gate · write-guard · worktree-create · worktree-remove · report-format
├── stacks/                        # stack skill packs copied into the project by setup
├── scripts/                       # by context, each with its own templates/
│   ├── config/                    # get <key> · for <file> · projects · validate; templates: config.json, config.schema.json
│   ├── setup/                     # workspace-projects · nx-projects · stack packs · enable-autoupdate; templates: AGENTS block, .worktreeinclude
│   ├── delivery/                  # init · status · close-plan · merge-block-states · ports · integrate; templates: plan, block
│   ├── docs/                      # detect-docs · migrate-docs · spec-layout; templates: spec, subject glossary, glossary, decision
│   ├── reuse/                     # reuse-scan · list-generators
│   ├── evidence/                  # collect · shoot · compose · record · audio · check-recorder · note · attach · visual-changes
│   ├── ui/                        # capture · compare-tokens
│   ├── friction/                  # lint-skill · find-repeated-work · send-feedback
│   └── lib/                       # shared modules
└── dev/                           # only for working on the plugin
    ├── SPEC.md
    ├── tests/
    └── evals/                     # cases (real requests), fixtures, run-local.mjs, RESULTS.md

project/                           # generated by setting-up-projects
├── AGENTS.md                      # short block: where specs, decisions and open plans live
├── .worktreeinclude
├── .zero-friction/
│   ├── config.json                # projects · commands · size criteria · tracker · git host · languages · playgrounds · DS sources and frequency
│   └── deliveries/
│       └── <id>/                  # plan.md (items + handoff state), one <block>.md per block, evidence/ (deleted with the plan)
├── .claude/
│   ├── settings.json              # project hooks and permissions, if any
│   └── skills/                    # stack skills: angular · java · nx · testing · storybook
└── docs/
    ├── GLOSSARY.md                # project-wide terms and the generated index term → subject glossaries
    ├── adr/
    │   └── 0001-oxlint-instead-of-eslint.md
    └── specs/
        ├── foundations/           # typography · color · spacing
        ├── shared/                # form-field · overlay
        ├── components/            # button · text-field · select (each with its DS divergences)
        │   └── button/            # spec.md · glossary.md (only when the subject has its own terms)
        ├── packages/              # one per lib package or entrypoint
        └── project/               # conventions, skill-writing preferences
```

### Limites da plataforma que moldam o desenho

- **Plugin não carrega `CLAUDE.md` próprio.** A [documentação de plugins](https://code.claude.com/docs/en/plugins-reference) manda usar skill ou hook, então a base entra por um hook SessionStart, com limite de 10 mil caracteres.
- **Plugin pode depender de outro plugin, mas o plugin não usa isso.** O campo `dependencies` do `plugin.json` instala o que falta junto, mas uma dependência ausente ou desligada faz o Claude Code recusar o plugin inteiro, e uma dependência de outro marketplace só carrega com `allowCrossMarketplaceDependenciesOn` ([docs](https://code.claude.com/docs/en/plugins/dependencies.md), lido em 23/12/2026). Desde a v0.18.0 o context-mode é complemento instalado pelo setup, sem `dependencies`; codegraph e RTK não são plugins, então também é o setup que instala.
- **Agentes de plugin ignoram hooks, `mcpServers` e `permissionMode` declarados neles** ([docs](https://code.claude.com/docs/en/sub-agents)). As travas vão no `hooks.json` do plugin e na lista de ferramentas de cada agente.
- **Subagente pode chamar subagente, mas o plugin não depende disso.** Desde 2026 um subagente abre os seus até 3 níveis por padrão (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`; [docs](https://code.claude.com/docs/en/sub-agents.md), lido em 23/12/2026). Quem despacha vários agentes continua sendo o workflow, não um agente orquestrador: cada nível a mais é outro relatório, outro contexto e outro custo.
- **Worktree nativo.** `isolation: worktree` num agente cria o worktree em `.claude/worktrees/`, bloqueia edição fora dele e limpa os vazios ([docs](https://code.claude.com/docs/en/worktrees)). O `.worktreeinclude` copia arquivos ignorados pelo git, como `.env`. O atalho que cria worktree a partir de um PR só funciona com GitHub e GitLab.
- **Workflows no plano Pro** precisam ser ligados em `/config` ([docs](https://code.claude.com/docs/en/workflows)).

## A base (`core.md`)

A base substitui caveman, ponytail e as regras de estilo do mattpocock, com uma resposta só para cada ponto em que eles brigavam.

1. **Linguagem direta, sem jargão de nicho.** Frases curtas, sem cumprimento, rodeio ou resumo no fim. Usa os termos que qualquer dev da área usa; termo do glossário do projeto vem explicado em meia frase na primeira vez. Sem siglas inventadas. Documento gravado (spec, PR, commit) é escrito em prosa normal, não em estilo telegráfico.
2. **Pesquisar o projeto antes de escrever.** Mapear onde a mudança toca (quem chama, testes, config, exports) com o codegraph e a busca, e seguir a escada de reuso: precisa existir? → já existe no projeto? → a plataforma ou a biblioteca padrão resolve? → uma dependência já instalada resolve? → só então escrever o mínimo. Nunca cortar validação, tratamento de erro, segurança ou acessibilidade.
3. **Pesquisar é etapa normal, não exceção.** Antes de perguntar, buscar no código o que o código responde. Pesquisar fora quando o caso pede (algo complexo, que exige desempenho, ou uma prática que pode ter mudado) e sugerir a troca dentro do padrão do projeto, com o custo, sem trocar sozinho. Perguntar à pessoa o que nem o código nem a web sabem, como regra de negócio ou combinado do time.
4. **Breaking change é opção normal.** Se a melhor solução quebra a API, dizer antes o que quebra e quem é afetado, e esperar o OK. Sem camada de compatibilidade a não ser que peçam. Em lib, o OK já puxa a entrada de changelog com o passo a passo de migração.
5. **Esforço do tamanho do pedido.** Pergunta, teste, revisão e documentação só quando mudam o resultado. Riscos e o que ficou de fora vão numa linha no fim só quando existem.
6. **A IA decide, o script executa.** Criar worktree, rodar checagens, abrir a story e tirar print, coletar resultado de teste e fechar a entrega são scripts. A IA escolhe o que rodar e lê o resultado.
7. **Só fala com a pessoa quando há algo para ela.** Retorno de agente sem decisão pendente não gera mensagem.

**Perguntas** seguem o formato do `grilling` do mattpocock: todas de uma vez, numeradas, cada uma com a resposta recomendada, de modo que "sim" aceite tudo. Só entra pergunta cuja resposta muda o que será feito, e fato que o agente pode descobrir sozinho não vira pergunta.

## Documentação viva

Cada tipo de documento tem um leitor e um tempo de vida.

| Documento | Onde fica | Para quem | Vida |
|---|---|---|---|
| Spec do assunto | `docs/specs/<area>/<subject>/spec.md` | Quem mantém o código e a IA | Permanente, editada a cada mudança |
| Glossário do assunto | `docs/specs/<area>/<subject>/glossary.md`, só quando o assunto tem termos próprios | Quem lê a spec | Permanente, junto com a spec |
| Histórico do assunto | Seção no fim da própria spec | Quem quer saber o porquê | Permanente, só cresce |
| Decisão transversal (ADR) | `docs/adr/NNNN-<title>.md` (`paths.decisions`) | Quem mexe em mais de um assunto | Permanente |
| Glossário geral | `docs/GLOSSARY.md` (`paths.glossary`) | IA e gente nova | Permanente; o índice é gerado por script |
| Evidências | `.zero-friction/deliveries/<id>/evidence/` (padrão) ou `<paths.evidence>/<id>/` | Quem revisa a entrega | Anexadas à issue ou ao PR na entrega; a cópia local some com o plano, salvo com `paths.evidence` fora da pasta de entregas |
| Plano e estado da entrega | `.zero-friction/deliveries/<id>/` (itens também numa issue, se houver tracker) | Quem está entregando, inclusive outro modelo | Apagado ao fechar |
| Changelog da lib | `CHANGELOG.md` do pacote e skill de uso | Quem usa a lib | Permanente, só mudança de uso |

### Spec por assunto (`writing-specs`)

O assunto é a coisa, não o pedido: "Botão", não "Acessibilidade do botão". Pode ser um componente, um entrypoint ou pacote da lib, algo compartilhado sem componente (overlay, tipografia, tokens de cor, ou o equivalente da stack, como o tema no Flutter) ou as preferências de como o projeto escreve skills. Antes de escrever, a skill procura uma spec do mesmo assunto pelo nome, pelos arquivos que a mudança toca e pelo glossário. Se acha, edita as seções afetadas e adiciona uma linha no histórico; se não acha, cria a spec descrevendo o que o assunto faz hoje, não só a mudança pedida.

Specs apontam umas para as outras quando dividem algo. Se a borda com outline vale só para o campo de texto, edita a spec `text-field`. Se vale também para o select, ela sobe para `shared/form-field`, e as duas specs passam a apontar para ela. Uma mudança que toca dois assuntos edita as duas specs.

```markdown
# Botão

O que é: um parágrafo.

## Comportamento
Regras atuais, em lista. Sem história aqui.

## API pública
Entradas, saídas, eventos, tokens.

## Termos
[glossary.md](glossary.md)

## Relacionadas
- shared/form-field/spec.md: foco e estados de desabilitado
- foundations/typography/spec.md: tamanho do texto
- [0002-tokens-de-um-pacote](../../../adr/0002-tokens-de-um-pacote.md): de onde vêm os tokens de cor

## Divergências do DS
| O que difere | Por quê | Desde |

## Histórico
| Data | Mudança | Motivo | Issue |
| 2026-12-12 | aria-label obrigatório sem texto visível | leitor de tela lia "botão" | PRT-123 |
```

Cada assunto tem a sua pasta, `docs/specs/<area>/<assunto>/spec.md`. Os títulos das seções seguem o idioma das specs escolhido no setup. O histórico é o changelog com motivo: data, uma linha do que mudou, uma linha do porquê e o código da issue quando houver.

### ADR só para o que cruza assuntos (`recording-decisions`)

Vira ADR a decisão que muda como vários assuntos são feitos: trocar ESLint por oxlint, adotar signals no lugar de RxJS para estado local, um padrão de nomes de tokens. Os ADRs ficam juntos em `paths.decisions` (padrão `docs/adr`). A spec de cada assunto afetado aponta para o ADR na seção "Relacionadas" e no histórico.

### Glossário por spec

Os termos de um assunto ficam em `glossary.md`, ao lado da spec, e só existem quando o assunto tem termos próprios; a seção "Termos" da spec é só o link para ele (e some quando não há termos próprios). O `docs/GLOSSARY.md` tem só os termos que valem para o projeto inteiro e um índice "termo → glossários onde aparece", refeito por `spec-layout.mjs index` e nunca editado à mão. Specs no formato antigo (`<area>/<assunto>.md`) passam para pastas com `spec-layout.mjs plan` (só lista) e `migrate`; o setup oferece isso ao rodar de novo. Quando um termo tem sentidos diferentes em dois assuntos, cada um fica no glossário do seu assunto, e a IA usa o sentido da spec que está lendo.

### Plano e estado da entrega (`planning-deliveries`)

Um plano por entrega, não um arquivo por ticket: título, specs afetadas, blocos com itens em lista e a checagem que fecha cada item. Cada bloco declara os arquivos e as interfaces que vai mudar e de que outro bloco depende; só roda em paralelo o que não se cruza.

O plano fica em `.zero-friction/deliveries/<id>/plan.md`, no checkout onde a sessão trabalha: o checkout principal ou um worktree ligado, como o de uma issue (DEV-1006) aberto fora do repositório. Os blocos, cada um no seu worktree, acham o plano pelo id no checkout que começou a execução. Com tracker ligado, os itens também viram uma issue só, com lista de tarefas. O estado da implementação fica sempre no arquivo local, porque ler arquivo é mais rápido e barato que ler issue: cada bloco tem o seu `<block>.md`, escrito só pelo agente daquele bloco, e o script `merge-block-states` junta os estados no `plan.md` no fim. O formato do estado é o de passagem de bastão do [ai-memory](https://github.com/akitaonrails/ai-memory): resumo de 2 a 3 frases, decisões pendentes e próximo passo. O `AGENTS.md` aponta para os planos abertos, para outros modelos acharem.

```markdown
# DLV-42 Borda com outline nos campos

Specs: shared/form-field, text-field, select

## Itens
- [x] Borda na spec compartilhada (checagem: story de text-field)
- [ ] Select usa a borda compartilhada (checagem: story de select)

## Estado (atualizado a cada parada)
Resumo: borda movida para form-field; select ainda com a borda antiga.
Decisões pendentes: raio de 4 ou 6 px no select? (recomendo 4)
Próximo passo: trocar o estilo em select.component.scss.
```

Ao fechar, a skill `delivering` passa o resumo para o histórico das specs e apaga a pasta (ou fecha a issue). O setup pergunta se a pasta entra no git: ignorada é mais limpo; commitada deixa continuar em outra máquina, e então um script apaga a pasta no último commit antes do PR e a checagem de fim de entrega barra se ela ainda estiver lá. O hook SessionStart lista planos abertos há mais de alguns dias.

### Changelog da lib (`writing-changelogs`)

O changelog responde só "o que muda para quem usa" e "como migrar". É escrito quando a API pública, o comportamento visível ou o visual padrão mudam, não a cada código alterado. O porquê interno fica no histórico da spec, e a skill de uso só é tocada quando o jeito de usar muda. O `implementer` termina dizendo se a API pública mudou e o quê, e só esse sim dispara o changelog. Em lib, a mesma skill gera o `RELEASE-SUMMARY.md` no idioma escolhido, que vira comentário de issue e pode ir para o Teams pelo pipeline.

## Fluxo de entrega

### Entrada e roteamento (`handling-requests`)

Todo pedido passa por `handling-requests`, que lê o pedido, olha o código e as specs afetadas e escolhe um caminho. Antes de começar, ela mostra o caminho em uma linha ("Vou tratar como pequeno: editar, lint do arquivo, testes afetados, PR"), e a pessoa pode mudar com uma palavra.

```mermaid
flowchart TD
    P[Pedido] --> R{handling-requests:<br/>tamanho, specs afetadas,<br/>breaking change?}
    R -->|pequeno| S1[Edita direto na sessão]
    R -->|médio| Q1[Pesquisa no código,<br/>depois perguntas que mudam o resultado]
    R -->|grande| Q2[Pesquisa no código e na web,<br/>depois perguntas completas]
    Q1 --> M2[Atualiza ou cria a spec]
    Q2 --> G2[Atualiza specs e ADR se cruzar assuntos]
    M2 --> M3[Plano de entrega]
    G2 --> G3[Plano com blocos independentes]
    M3 --> W[Workflow run-delivery]
    G3 --> W
    S1 --> V[Checagens do que foi afetado]
    W --> V
    V --> E[Entrega: PR ou branch de entrega]
    E --> F[Fecha: histórico na spec,<br/>apaga o plano]
    R -.->|breaking change| B[Avisa e espera o OK]
```

O tamanho mede incerteza e risco, não número de arquivos: decisões em aberto, API pública que quebra ou só ganha, blocos que podem ser entregues separados e projetos afetados. Os critérios ficam em `sizing`, globais, e cada projeto de `projects` pode sobrescrever os seus (`config.mjs for <arquivo>` mostra os que valem). Padrão:

- **Pequeno:** nenhuma decisão em aberto; a API pública não muda; uma peça para entregar; um projeto. Exemplos: trocar a cor padrão, corrigir um bug com causa clara.
- **Médio:** uma ou duas decisões em aberto, ou API pública que só ganha (uma entrada, export ou endpoint novo), ou dois projetos afetados.
- **Grande:** três ou mais decisões em aberto, ou API pública que quebra, ou blocos que podem ser entregues separados, ou três ou mais projetos afetados.

Cada etapa só roda quando a coluna da direita é verdadeira:

| Etapa | Pequeno | Médio | Grande | Roda quando |
|---|---|---|---|---|
| Perguntas | não | curtas | completas | Existe decisão que só a pessoa pode tomar |
| Spec | só histórico | edita | edita ou cria | O comportamento ou a API mudam |
| Worktree | não | por bloco | por bloco | O trabalho roda no `run-delivery` |
| Stories | se mudou visual | se mudou visual | sim | Componente novo, variante nova ou API mudou |
| Checagem visual | não | se mudou visual | se mudou visual | Mudança visual além de um token |
| Validação da pessoa | se mudou visual | sim | sim | Há algo para ver |
| Testes novos ou alterados | se mudou lógica | se mudou lógica | sim | Mudou regra, não só aparência |
| Testes rodados | afetados | afetados | afetados | Sempre, só o que a mudança alcança |
| Skill de uso e changelog | se mudou API | se mudou API | se mudou API | Quem usa a lib precisa fazer algo diferente |
| Revisão | lint e hooks | um `reviewer` com 4 lentes | por bloco e uma final; 4 lentes em paralelo se mexe em API pública | O diff passa de algumas linhas |
| CI | afetados | afetados | afetados | Sempre, via `nx affected` ou o pipeline do PR |

Uma rota de bug começa por um teste que reproduz o problema antes da correção.

### Perguntas e pesquisa (`asking-questions`, `researching`)

A pesquisa tem três fontes, e `researching` decide qual usar: o código (agente Explore do Claude Code mais o codegraph), a web (agente `researcher`, porque páginas enchem o contexto) e a pessoa, para o que só ela sabe. `asking-questions` chama a pesquisa antes de montar as perguntas, para não perguntar o que o código responde.

Depois de responder, `researching` olha uma vez para o que a pessoa não pediu e oferece no máximo três sugestões, cada uma com o que dá ao projeto e o custo: um pacote de domínio ainda não instalado que toca o pedido (`detect-stacks.mjs --not-installed --kind domain`), um script que troca uma revisão manual por uma checagem, ou a skill, o MCP ou a CLI oficial de quem publica o que o projeto usa. Nada é instalado por causa da sugestão. Skill e MCP de terceiros rodam com as permissões do agente e contagem de instalação pode ser inflada, então a sugestão diz quem publica, recomenda ler os arquivos antes, prefere o publicado pelo fornecedor com commit fixado e nunca indica uma skill que busca instruções na web em tempo de execução.

### Issues atribuídas (`picking-up-issues`)

Lista as issues atribuídas à pessoa no tracker ligado que ainda não têm spec ou plano. Para cada uma, pergunta se vira spec nova, edição de spec existente, entrega pequena sem spec ou se fica para depois. A triagem nunca edita a issue; quando ela vira trabalho, `updating-issues` assume. Roda quando pedida, ou no SessionStart só contando quantas há. No início do dia, resume o que mudou desde a última sessão: PRs, pipeline, comentários, issues novas.

## Orquestração

### Decisões na sessão principal, trabalho no workflow

Perguntas, spec e plano ficam na sessão principal, porque são conversa com a pessoa. Implementação, checagem, revisão e PR rodam no workflow dinâmico `workflows/run-delivery.js` ([docs](https://code.claude.com/docs/en/workflows)): ele lê o plano, roda um `implementer` por bloco em worktree próprio, roda a checagem de fim de entrega, chama o `reviewer`, faz uma rodada de correção e abre o PR.

O retorno de cada agente vai para uma variável do script, não para a conversa. O progresso aparece em `/workflows` e numa linha abaixo do campo de texto, e a sessão principal só recebe a resposta final ([fonte](https://code.claude.com/docs/en/workflows#when-to-use-a-workflow)). Sem aviso a cada agente, a sessão principal não tem turno para responder, o que acaba com o "Nenhuma pergunta" repetido.

`handling-requests` decide pelo `orchestration` do config:

- `mode: auto` (padrão): usa o `run-delivery` quando o plano tem pelo menos `minIndependentBlocks` (padrão 2) blocos sem dependência entre si, ou quando chegam dois ou mais pedidos pequenos de uma vez que mexem em mais que o código. Um bloco só vai para um `implementer` fora da conversa, sem workflow.
- `mode: workflow` sempre usa o workflow; `mode: main` nunca.
- `maxParallel` (padrão 4) limita quantos blocos rodam ao mesmo tempo; o workflow roda em ondas desse tamanho.
- `tokenBudget` (padrão 1,5 milhão) é a linha de aviso de uma entrega: o plano diz o tamanho previsto e o relatório avisa quando passa.
- `workflowMinBlocks` e `workflowMinRequests`, das versões antigas, ainda funcionam e viram `minIndependentBlocks`.

Fica na sessão principal: um pedido pequeno sozinho que mexe em um ou dois arquivos, uma pergunta sobre o código, ou quando a pessoa quer acompanhar passo a passo. O EDD ajusta esses limites com números.

```mermaid
sequenceDiagram
  participant V as Pessoa
  participant P as Sessão principal
  participant W as Workflow run-delivery
  participant A as Agentes
  V->>P: pedido
  P->>V: perguntas
  V->>P: respostas
  P->>P: spec e plano
  P->>W: inicia com o caminho do plano
  W->>A: um implementer por bloco, em worktree
  A-->>W: JSON curto: estado, decisões, arquivo
  W->>A: checagem e reviewer
  A-->>W: achados
  alt decisão da pessoa
    W-->>P: decisão pendente, gravada no plano
    P->>V: pergunta
    V->>P: resposta
    P->>W: relança
  end
  W-->>P: PR aberto e resumo
  P->>V: validação
```

### Arquivo de estado como canal

O script passa a cada agente só o caminho da pasta da entrega e o bloco dele, não o texto do plano. Cada agente grava o estado do seu bloco no próprio `<block>.md`, para dois agentes em paralelo não sobrescreverem o mesmo arquivo, e devolve ao script um JSON curto num esquema fixo (estado, decisões pendentes, caminho do arquivo), que o workflow valida pelo `schema` do `agent()` ([fonte](https://code.claude.com/docs/en/workflows#what-the-saved-script-looks-like)). Uma sessão em segundo plano, ou outro modelo que continue a entrega, lê a mesma pasta em vez de receber um resumo longo por mensagem.

### Decisões no meio do workflow

O workflow não aceita pergunta no meio; para aprovação entre etapas, cada etapa roda como um workflow próprio ([fonte](https://code.claude.com/docs/en/workflows#behavior-and-limits)). Quando um agente encontra uma decisão que é da pessoa, ele a grava em "Decisões pendentes" e o script termina a fase. A sessão principal pergunta e relança. Ao relançar na mesma sessão, os agentes que terminaram devolvem o resultado salvo; um agente que falhou ou cujo prompt mudou roda de novo, e todos os que o script inicia depois dele também ([fonte](https://code.claude.com/docs/en/workflows#resume-after-a-pause)). Por isso o script põe os pontos de decisão no fim de cada fase.

### Várias entregas ao mesmo tempo

Cada entrega pode ir para uma sessão em segundo plano: `claude --bg "<pedido>"` inicia uma sessão que vai direto para segundo plano, `claude agents` mostra o que está rodando, o que precisa da pessoa e o que terminou, e cada sessão escreve num worktree próprio em `.claude/worktrees/` ([fonte](https://code.claude.com/docs/en/agent-view)). Agent view está em research preview. Se a sessão vai para segundo plano no meio de um workflow, o workflow não continua sozinho; é preciso pedir para relançar ([fonte](https://code.claude.com/docs/en/workflows#resume-after-you-leave-the-session)).

### Travas e alternativas

Cada agente termina com um relatório curto num formato fixo (feito, decisões pendentes, arquivos tocados), e o hook SubagentStop (`report-format`) recusa relatório fora do formato. Nos casos que usam subagente fora do workflow, vale a regra 7 da base.

Alternativas avaliadas ([comparação na documentação](https://code.claude.com/docs/en/agents)):

| Opção | O que a sessão principal recebe | Por que não é o padrão |
|---|---|---|
| [Subagente em segundo plano](https://code.claude.com/docs/en/sub-agents) | Um aviso de término por subagente | Cinco subagentes são cinco relatórios na conversa, e a sessão principal decide cada passo |
| [Agent teams](https://code.claude.com/docs/en/agent-teams) | Aviso de cada teammate ocioso | Experimental, mais tokens, sem worktree por teammate, não volta com `/resume`; fica para pesquisa ou revisão com vários ângulos |

O primeiro EDD compara o mesmo caso médio com subagentes, workflow e agent teams, em tempo, tokens e resultado.

## Qualidade

### Travas por hook

O que precisa valer sempre fica em hook, porque instrução em skill é pedido, não garantia:

- **SessionStart:** injeta a base e lista planos abertos.
- **PostToolUse** em Edit e Write: formata e roda lint só no arquivo editado.
- **PreToolUse:** trava escrita no checkout principal e fora do worktree, e shell de escrita no `reviewer`.
- **SubagentStop e Stop:** lint e checagem de tipos do que foi afetado; se falha, devolve o erro e o agente continua (código 2), com limite de tentativas. Confere também o formato do relatório. Um subagente com a ferramenta `SubagentHandback` (Claude Code v2.1.271+, modo auto) entrega o relatório por ela; aí o `report-format` confere `tool_input.message` no PreToolUse dessa ferramenta e nega com as seções que faltam, e o SubagentStop deixa passar o texto de fechamento que vem depois.
- **WorktreeCreate:** vaga, portas e install, para vários Storybooks ao mesmo tempo.
- **WorktreeRemove:** remove o worktree limpo que o WorktreeCreate criou; mantém o que tem mudança não commitada e a branch que tem commits próprios. Sem ele, o Claude Code deixa os worktrees do hook para trás. Atenção: quando um subagente ou um agente de workflow termina, o Claude Code mantém o worktree que um hook WorktreeCreate fez e não roda o WorktreeRemove (pesquisa de 23/12/2026). Então a limpeza dos worktrees dos blocos é do plugin: `integrate.mjs` remove o worktree `delivery-<id>` ao integrar, e o `delivering` remove os dos blocos depois do merge (`wt.mjs remove`). Entre o fim do workflow e o merge (ou numa entrega abandonada), os worktrees dos blocos ficam no disco; desde a 0.31.0 o `wt.mjs finish --all` os remove quando o trabalho deles já está no branch da entrega ou na base, e o início da sessão e a trava de saída os nomeiam.

Os comandos exatos (oxlint ou eslint, tsc, `nx affected`) ficam em `.zero-friction/config.json`, gerado pelo setup, e as checagens rodam só sobre o que o agente mudou, com os comandos do projeto de cada arquivo (cada item de `projects` pode sobrescrever `commands`). Skills e agentes leem a config por `scripts/config/config.mjs` (`get <chave>`, `for <arquivo>`, `projects`), nunca o JSON cru. A checagem completa (`commands.fullCheck`) é uma lista de itens com nome; quem a roda roda todos e informa cada um pelo nome.

### Testes

Nenhum agente roda a suíte inteira para "ter certeza".

| Nível | Quando | O que roda |
|---|---|---|
| Local | Durante a implementação, pelos hooks | Lint e formatação do arquivo, tipos, testes do arquivo |
| Afetados | Antes de abrir o PR | Testes, build e stories do que a mudança alcança, com folga para dependências indiretas (injeção de dependência, templates) |
| Entrega | No pipeline do PR | Suíte e build completos, ou o que o CI do projeto definir |

| Mudança | Teste |
|---|---|
| Bug | Teste que reproduz o bug primeiro, depois a correção |
| Código puro e complexo (cálculo, parser, regras com muitos estados) | TDD |
| Comportamento novo de componente | Testes do contrato público, de preferência no `play` da story completa |
| Mudança só visual | Story e checagem visual, sem teste novo |
| Refatoração sem mudar comportamento | Os testes que já existem |

Fora dos casos de TDD, o teste vem depois da implementação, porque as perguntas e a pesquisa já pegam o que o TDD pegaria.

### Validação visual e playgrounds (`checking-ui`)

A checagem começa por um script: abre a story ou a página certa, ajusta a largura, tira print, lê erros do console e entrega tudo com o link direto para o que mudou. Quando o script não basta:

| Ferramenta | Quando usar | Por quê |
|---|---|---|
| Script com Playwright | Sempre primeiro | Barato, repetível, roda no pipeline |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Rede, console com stack, desempenho, Lighthouse, CSS aplicado | Chrome isolado, estado limpo a cada vez |
| [Claude in Chrome](https://code.claude.com/docs/en/chrome) | Fluxo que precisa do login da pessoa, gravar GIF | Usa a sessão real; menos repetível |

Mudança no shell, navegação entre rotas, native federation e Angular Elements só aparecem numa aplicação de verdade. Para esses casos o setup registra no config qual playground cobre o quê, e `implementing` decide onde validar: story, playground ou os dois. No playground a prova é um teste e2e, com o link da tela. `checking-ui` também roda o addon de a11y no `play` da story e, quando o config define limites, Lighthouse e rede pelo Chrome DevTools MCP.

### Stories (`writing-stories`)

Poucas stories que provam muito:

- **Guia primeiro:** a primeira página de cada componente (ou pacote sem tela) é um guia montado a partir da skill de uso. No Storybook a ordem fica em `storySorts` no `.storybook/main.ts` ([docs](https://storybook.js.org/docs/writing-stories/naming-components-and-hierarchy)).
- **Uma story completa:** um exemplo com tudo ligado, com o `play` testando o fluxo em passos (`step()`), no lugar de variantes repetidas.
- **Stories de estado só quando o visual muda**, com algumas entradas alteradas numa story só.
- **Viewport só quando o comportamento muda com a largura** (`globals: { viewport: ... }`).
- **Design system conectado como fonte:** exemplos de comportamento do Figma ou do artefato viram a base das stories.

Testes de story rodam pelo addon de Vitest ([docs](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon)). A skill só carrega em projeto com Storybook ou ferramenta parecida.

### Verificação contra o design system (`checking-design-system`)

Compara o código com as fontes que o setup registrou em `designSystem.sources`, cada uma com um papel: `design-reference` (de onde vem o design, como o componente deve ficar) ou `component-check` (onde os componentes prontos são conferidos, por exemplo um Storybook público). As fontes podem ser Figma pelo MCP do Figma (com Code Connect onde houver), um artefato do Claude, um Storybook ou um arquivo de tokens, ou qualquer coisa legível por MCP, API ou arquivo; a comparação de tokens usa o arquivo da primeira fonte `tokens`. Confere nome e mapeamento de componentes, variantes e propriedades, tokens (cor, tipografia, espaço) e, com `checking-ui`, a tela da story contra o frame. Cor crua no lugar de token vira regra de lint ([guia da Figma](https://www.figma.com/blog/how-to-prevent-drift-in-your-design-system/)).

Toda entrega confere só os componentes que mudaram; a varredura completa roda na frequência escolhida no setup: na máquina, com `/loop` ou tarefa agendada do Desktop; na nuvem, com [tarefa agendada](https://code.claude.com/docs/en/routines), que só funciona com repositório do GitHub; com Bitbucket, máquina local ou job agendado no pipeline.

Divergência aceita fica na seção "Divergências do DS" da spec do assunto a que pertence (tipografia na spec de tipografia, borda de campo na spec do campo), com o que difere e o porquê. A seção aparece na story de guia, e a checagem só avisa das novas.

### Evidências (`capturing-evidence`)

Junta a prova de que a entrega funciona: prints da story ou do playground (antes e depois, quando o visual muda) e, quando vale, um vídeo. Os passos do vídeo saem do `play` da story ou do teste e2e; o setup grava rotas e viewports. Por padrão a evidência fica na pasta da entrega (`.zero-friction/deliveries/<id>/evidence/`), o que deixa o repositório leve. Quando a entrega é dada como entregue, `delivering` anexa os arquivos à issue do tracker (ou ao PR, sem tracker) pela conexão configurada, com o sim da pessoa, e avisa numa linha que o plano e a evidência local serão apagados quando o plano fechar. Com `paths.evidence` apontando para uma pasta fora da pasta de entregas, a evidência fica em `<paths.evidence>/<id>/`, sobrevive à entrega e o PR ou a issue apontam para ela, sem aviso.

O vídeo é um por entrega, com uma cena por story ou página, descrita num roteiro (`script.json`): cada cena abre com um cartão (título e o que mudou), cada passo destaca o alvo, escurece o resto e mostra a legenda, e um cartão final lista o que mais a entrega traz. Som é opcional: narração de cada passo pela voz do próprio sistema e música de fundo (gerada ou um arquivo que o projeto pode usar), baixada sob a narração. Junto do vídeo sai uma folha de contato (um quadro por passo com a legenda), que o agente lê para conferir cada passo, e o `review.html` reúne tudo numa página para a pessoa e o produto revisarem. No encerramento, `attach.mjs` manda a nota e os arquivos num só comentário, junto do comentário de encerramento da issue.

Tudo é configurável em `evidence` no config, com padrões razoáveis: viewports (os de `ui.viewports`), temas claro e/ou escuro, formato da imagem (png ou jpeg), recorte no componente, antes e depois lado a lado num só arquivo, vídeo ligado ou não (duração total, formato mp4, webm ou gif, tamanho do quadro, ritmo, destaque, legendas, cartões, folha de contato), som (`audio`: narração, música, volume, motor de voz), tamanho máximo do anexo, modelo do texto que acompanha a evidência, onde anexar (tracker, PR, os dois ou nenhum), o que conta como mudança visual (globs), seletores mascarados (datas, avatares) e animações congeladas. Scripts: `visual-changes`, `shoot`, `compose`, `record`, `audio`, `note`, `attach`.

## Entrega

### PR por entrega (`delivering`)

Cada entrega vira um PR próprio, e `delivering` acompanha até o merge. Quem não conecta o git host fica com o branch de entrega e o script de integração. O setup pergunta e grava a escolha.

```mermaid
sequenceDiagram
    participant S as Sessão ou workflow
    participant B as Git host
    participant N as Pipeline
    participant V as Pessoa
    S->>S: Checagens afetadas passam (hook)
    S->>S: Apaga o plano, se estava commitado
    S->>B: Push e abre o PR com resumo e issue
    B->>N: Dispara o pipeline
    loop até ficar verde ou 3 tentativas
        S->>N: Lê o status
        N-->>S: Falhou em X
        S->>B: Corrige e faz push
    end
    S->>V: PR verde, pede o OK
    V-->>S: OK
    S->>B: Rebase, se preciso, e merge
    S->>S: Histórico na spec
```

O merge sempre espera o OK, porque mexe no branch compartilhado. Quando o pipeline falha, `delivering` lê o log e separa falha intermitente, de infraestrutura e de código antes de corrigir. Comentários de revisão no PR são agrupados: o que é claro é aplicado, e o resto ganha um rascunho de resposta. Para PR de outra pessoa, `reviewing` roda o `reviewer` e devolve comentários como rascunho para a pessoa postar.

A conexão com git host e tracker é escolhida no setup: a skill pesquisa as opções da ferramenta (MCP oficial, CLI ou API), sugere uma e grava no config. Token fica no `userConfig` do plugin, guardado no cofre de credenciais do Claude Code. Opções conhecidas:

- **Bitbucket:** o MCP da Atlassian, que cria e mescla PR e lê pipeline ([anúncio](https://www.atlassian.com/blog/bitbucket/the-atlassian-rovo-mcp-server-now-supports-bitbucket-cloud)), a CLI [TWG](https://developer.atlassian.com/cloud/twg-cli/surfaces/bitbucket) ou a API REST.
- **GitHub:** a CLI `gh` ou o MCP do GitHub.
- **Nx Cloud:** o [self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci) lê e corrige o pipeline, e o [Nx MCP](https://nx.dev/docs/reference/nx-mcp) lê o status do pipeline do branch atual.

### Pipeline (`tuning-pipelines`)

Guia para montar ou enxugar o pipeline em qualquer serviço. Mede antes (tempo e custo por etapa) e segue do mais barato ao mais caro:

1. Rodar só o afetado (`nx affected` ou equivalente).
2. Cache remoto de tarefas e dependências.
3. Falhar cedo: lint e tipos antes de build e testes longos.
4. Dividir tarefas pesadas: com Nx Cloud, o [Atomizer](https://nx.dev/docs/features/ci-features/split-e2e-tasks) quebra testes e e2e por arquivo; sem ele, shards fixos.
5. [Ultracache](https://nx.dev/blog/dynamic-task-packing-ultracache) e self-healing CI, para quem usa Nx Cloud.

Traz os scripts e o passo a passo de Nx Cloud. O setup só oferece; nada é ligado sem pedido. Release, com `RELEASE-SUMMARY.md`, comentário no tracker e aviso no Teams, sai de `writing-changelogs` mais um passo do pipeline.

## Skills de construção

### Como o plugin escreve skills e agentes (`authoring-skills`)

As mesmas regras valem para o plugin e para tudo que ele gera, a partir do [guia de autoria da Anthropic](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices), do [skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator) e do que presta no [auto-skill](https://github.com/stickfigure023/vibe-coding-cn/blob/develop/skills/auto-skill/SKILL.md):

- **Tamanho:** `SKILL.md` com menos de 500 linhas; detalhe em referências ligadas direto do `SKILL.md` (um nível só); índice no topo de referência com mais de 100 linhas.
- **Descrição:** em terceira pessoa, com o que faz, quando usar e quando não usar ("Not for"), com as palavras que disparam. Nome em minúsculas, números e hífens; o gerúndio é sugerido (o lint avisa, não barra), e substantivo ou imperativo também valem, como no guia da Anthropic.
- **Explicar o porquê, sem SEMPRE e NUNCA em maiúsculas.** Falha de modelo barato se corrige com exemplo, nome ou mensagem melhor; o que é crítico é garantido por script ou hook.
- **Do auto-skill:** não afirmar sem dizer como verificar, três exemplos com critério de aceite, seção de manutenção (fontes, data, limites).
- **Enxuto:** cada parágrafo vale os tokens que custa.
- **Agentes:** as mesmas regras; descrição curta, detalhe no corpo, ferramentas limitadas.

O script `lint-skill` confere o que dá sem modelo: linhas, índice, frontmatter, links de um nível, palavras em maiúsculas. A qualidade sai de `running-evals`.

Em lib, `authoring-skills` cria as skills de uso dos consumidores pelo processo do particles: fonte em `skills/`, espelhos gerados por hook, validadores, changelog congelado por versão. Skill de uso só fala de uso; explicação de comportamento fica num arquivo referenciado. O mesmo md de uso vira a página de guia no Storybook.

### MCP (`building-mcp-servers`)

Segue as quatro fases do [mcp-builder da Anthropic](https://github.com/anthropics/skills/tree/main/skills/mcp-builder): pesquisa e plano, implementação, teste com o MCP Inspector e avaliação. Fixa a especificação de 2026-07-28, sem estado de sessão, e o SDK de TypeScript v2 (`@modelcontextprotocol/server`) ([changelog](https://modelcontextprotocol.io/specification/latest/changelog)). stdio para servidor local, HTTP para remoto. Poucas ferramentas, agrupadas, com nomes prefixados, resposta enxuta com opção detalhada e erros que dizem como corrigir ([guia da Anthropic](https://anthropic.com/engineering/writing-tools-for-agents)).

Padrões de referência, tirados do MCP do chat do editor de formulário do particles (DEV-1006):

- **Núcleo único, dois transportes:** as mesmas ferramentas servem ao chat do produto e a um executável stdio para teste. O contrato é um tipo só (instruções, ferramentas, recursos, chamar, ler).
- **Apelido legível na sessão:** o modelo usa nomes que entende, o servidor troca por uuid, e cada resposta devolve só o que mudou, o que falta e os erros.
- **Ferramenta que executa em vez de opinar:** operações com entrada e saída definidas, que a ferramenta roda de verdade (`check_operation`, `try_form`); o fechamento devolve também as decisões em que o modelo chutou, com alternativas.
- **Guias como recursos**, lidos quando precisa, em vez de irem inteiros no prompt.
- **SDK em servidor publicado:** protocolo à mão serve para teste; publicado, usa o SDK v2.

### EDD (`running-evals`)

EDD (eval-driven development) é TDD para comportamento de IA: antes de mudar uma skill, um agente, um MCP ou um prompt, escrever casos que dizem o que é certo, rodar a versão atual como linha de base e comparar depois ([LangChain](https://www.langchain.com/blog/what-is-eval-driven-development), [Anthropic](https://anthropic.com/engineering/demystifying-evals-for-ai-agents)). É o jeito padrão de criar qualquer peça de IA no plugin.

```mermaid
flowchart LR
    A[Definir o que é bom:<br/>casos e critérios] --> B[Rodar e medir:<br/>acerto, tempo, tokens]
    B --> C{Atingiu o critério?}
    C -->|não, e ainda há orçamento| D[Ler as execuções<br/>e ajustar]
    D --> B
    C -->|sim| E[Casos viram<br/>suíte de regressão]
    C -->|orçamento acabou| F[Mostra o melhor resultado<br/>e o que faltou]
```

O orçamento (rodadas e custo máximo) é definido no início. A ferramenta é `claude plugin eval`, que roda cada caso com e sem o plugin, com checagens gratuitas e por modelo, e limita o custo com `--max-cost-usd` ([docs](https://code.claude.com/docs/en/plugin-evals.md)). A skill começa lendo execuções e listando falhas reais, e só depois escreve casos ([Hamel Husain](https://hamel.dev/blog/posts/evals-faq/)); a Anthropic sugere começar com 20 a 50 casos.

Guia por tipo de peça:

- **Plugin:** casos em `dev/evals/` tirados de pedidos reais ("trocar a cor padrão do botão" é pequeno, não abre worktree e termina abaixo de N tokens).
- **Skills:** versão nova contra a anterior, e se a descrição dispara nos pedidos certos e não nos parecidos.
- **MCPs:** perguntas reais com resposta verificável, medindo acerto, número de chamadas e tokens.

Regras de medição, vindas do EDD do DEV-1006:

- **Duas camadas:** uma sem modelo (testes com cenários descritos pelo sentido) e uma com modelo (geradores sem contexto, um juiz que executa o cenário e um controle negativo: a referência boa passa e a ruim falha).
- **Registro de cada rodada:** data, modelo, commit, alteração local e comparação com a linha de base.
- **Modelo fixo** pela versão exata, nunca por apelido como `latest`.
- **Linha de base no mesmo harness** da comparação.
- **"Não piorou" definido antes de rodar**, com 5 a 10 gerações por caso, comparando mediana e faixa.
- **Um corte por rodada.**
- **Texto ou ferramenta que o modelo lê só muda com medição;** checagem que bloqueia é só para defeito verificável, o resto vira sugestão.
- **Um caso reservado**, escrito sem ver os guias, para pegar ajuste demais aos casos conhecidos.
- **Rodar por script com chamadas diretas à API**, em lote, em vez de subagentes.

A primeira suíte mede o plugin contra o fluxo atual com três pedidos reais (pequeno, médio, grande), somando uma peça por vez: fluxo atual; + RTK e context-mode; + base; + codegraph; + agentes e workflow. A métrica principal é o custo por entrega aprovada (tokens e tempo até a aprovação), ao lado de retrabalho e falhas achadas depois. O primeiro caso de projeto é o Zero, que usa OpenSpec e migra para o plugin.

### Reuso e geradores (`generating-code`, `extracting-generators`)

O plano de cada bloco tem as linhas "Reuso e geração": código parecido que já existe, o gerador que cria aquele tipo de arquivo e a peça compartilhada a usar. O revisor trata linha vazia como bloqueio.

- **Registro de geradores:** `generators` no config lista os geradores que o time usa (comando, `creates` com os globs que ele cria, `dryRun`). `scripts/reuse/list-generators.mjs` encontra os candidatos: Nx (local e de plugin), schematics do Angular, Plop, turbo gen, mason, JHipster, tarefas Gradle e scripts `gen*`. O hook de escrita barra uma vez a escrita à mão de um arquivo que um gerador registrado cria e diz o comando.
- **`generating-code`:** listar, pré-visualizar com `--dry-run`, rodar e só então editar. Também diz como transformar um script rodado à mão em target do Nx com cache.
- **Detector de repetição:** no Stop, depois das checagens, `scripts/reuse/reuse-scan.mjs` compara o que a mudança adicionou com o resto do projeto (motor próprio, ou jscpd/PMD CPD). Mostra uma vez onde o código se repete e não bloqueia de novo pelo mesmo achado.
- **Regra de três:** extrair só na terceira cópia de código que muda pelo mesmo motivo (na segunda quando o bloco é longo). Parâmetro que descreve quem chama ("modo", "isEspecial") é sinal de abstração errada. Quando a terceira cópia é a que está sendo escrita, a base comum sai na mesma mudança, se a API pública não muda. Um gerador novo é ferramenta do time e espera o sim da pessoa (`extracting-generators`).

## Setup do projeto (`setting-up-projects`)

Roda uma vez por projeto e de novo quando a stack muda.

1. **Lê o projeto:** gerenciador de pacotes, Nx (com `nx-projects.mjs`, que lista os projetos do workspace), linguagens, testes, lint e formatação, git host, tracker, CI, playgrounds, Storybook, design system conectado, docs e skills existentes.
2. **Pesquisa:** boas práticas da stack e as formas de conectar git host e tracker, com o custo de cada sugestão.
3. **Briefing, de uma vez, com resposta recomendada em cada item:** tracker e conexão; PR ou branch de entrega; plano no git ou ignorado, e onde fica a evidência (padrão: na pasta da entrega); idioma das specs e do release; os projetos e o tipo de cada um, app ou lib (lib oferece `authoring-skills`; um workspace pode misturar os dois); playgrounds e o que cobrem; fontes do design system, cada uma com o seu papel, e frequência da varredura; ao rodar de novo com specs no formato antigo, a migração para uma pasta por assunto; guia de pipeline e Nx Cloud; pacotes de domínio que combinam com o projeto, cada um com o motivo.
4. **Gera:** `.zero-friction/config.json`; as skills de stack e de domínio escolhidas, em inglês; os hooks do projeto; `.worktreeinclude`; a estrutura de `docs/`; o trecho do `AGENTS.md` que aponta para specs e planos abertos.
5. **Instala complementos:** context-mode como plugin complementar, instalado pelo setup no mesmo escopo do zero-friction (sem `dependencies` desde a v0.18.0); codegraph no escopo do projeto (`codegraph install --yes --target=claude --location=local` e `codegraph init`); RTK só com OK, porque altera o `settings.json` global (`rtk init --global --auto-patch`). Para Nx e Angular, só os MCPs oficiais, com guias curtos nas skills de stack.
6. **Detecta a documentação existente** e migra só com o sim da pessoa.

| Formato | Sinais | Como vira o formato do plugin |
|---|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | `openspec/specs/`, `openspec/changes/`, `openspec/changes/archive/` | Spec de capacidade vira spec do assunto; mudanças abertas viram planos; arquivadas viram linhas de histórico com a data da pasta |
| mattpocock | `.scratch/<feature>/spec.md`, `issues/`, `GLOSSARY.md` ou `CONTEXT.md`, `docs/adr/` | Specs do mesmo assunto se fundem; termos de um assunto vão para o `glossary.md` dele; ADR de um assunto vira histórico; tickets terminados são apagados |
| [Spec Kit](https://learn.microsoft.com/en-us/training/modules/spec-driven-development-github-spec-kit-enterprise-developers/3-examine-github-spec-kit) | `.specify/`, `specs/NNN-<feature>/` | `constitution.md` vira regras do projeto; specs de feature se fundem por assunto |
| Próprio ou de outro plugin | Pastas como spec, requirements, adr, decisions, glossary, docs | Mostra uma amostra de cada grupo e pergunta o que é antes de propor o mapeamento |
| Nenhum | Nada encontrado | Estrutura vazia; specs iniciais só para os assuntos escolhidos, geradas do código |

Para cada formato, a pessoa escolhe: **migrar** (lista do que vira o quê, aprovada, num PR próprio), **manter como referência** (o plugin lê os antigos e escreve só no formato novo) ou **não mexer**. A detecção é um script da skill de setup, não um MCP.

### Saúde e melhoria (`checking-health`, `improving-friction`)

`checking-health` confere se os comandos do config rodam, as dependências estão instaladas, o índice do codegraph está atualizado e se apareceu documentação em outro formato depois do setup.

`improving-friction` procura trabalho repetido: o mesmo comando digitado várias vezes, a mesma pergunta em entregas diferentes, um passo manual que sempre segue outro, uma correção que o revisor sempre pede. Para cada padrão propõe a peça certa (regra na base ou numa skill, script, hook, MCP ou agente). Lê planos, históricos e, com permissão, os registros das sessões. Nada é criado sem o sim da pessoa. No projeto consumidor a skill não roda EDD: ajusta o fluxo do projeto e registra cada melhoria em `.zero-friction/friction-feedback.md` (padrão, peça criada, onde ficou, local ou generalizável). EDD no consumidor só quando a pessoa pede ou na criação de um MCP. Os itens generalizáveis viram uma issue no repositório do plugin (`send-feedback.mjs`): a skill reescreve cada um em termos agnósticos, sem regra de negócio, código, nomes internos ou trechos de spec, mostra o texto final para uma única aprovação e só então envia, por `gh`, pelo MCP do GitHub ou por um link de issue pré-preenchido. O EDD dessas melhorias roda no repositório do zero-friction. A primeira candidata já conhecida é `upgrading-dependencies`: seguir as migrações oficiais de Angular, Nx ou Storybook num worktree e rodar a validação completa.

## MCP próprio

O plugin começa sem MCP próprio. O critério:

- **Skill** guarda julgamento e roteiro.
- **Hook** guarda garantia.
- **MCP** guarda operação com entrada e saída definidas, que mais de um cliente usa ou que precisa de um processo rodando, como um índice.

| Parte do fluxo | Decisão |
|---|---|
| Consulta às docs do projeto (spec do assunto, specs por arquivo, termo, decisões) | Primeiro candidato. Entra como servidor local stdio, só leitura, quando o EDD mostrar que reduz tokens e tempo contra a busca em arquivos, ou antes disso se outra ferramenta (outro editor, outro agente) precisar ler as specs |
| Estado das entregas | Arquivo e script; vira MCP só se várias ferramentas precisarem do mesmo estado ao mesmo tempo |
| Roteamento, comandos do projeto, PR e pipeline, evals | Não: skill, context-mode, RTK, MCPs da Atlassian e do Nx e `claude plugin eval` já cobrem |
| Travas de qualidade | Nunca: ficam em hook, que pode chamar uma ferramenta de MCP se o de docs existir |
| Uso e migração de uma lib | No MCP da própria lib, não no plugin |

## Não confirmado

- Endpoints oficiais da API REST do Bitbucket (a página não abriu).
- Se o Nx MCP foi testado com Bitbucket.
- Se oxlint roda plugins de ESLint em templates Angular; a documentação diz que plugins em JS ainda não leem formatos como Vue, Svelte e Angular. oxfmt ainda é beta (0.82).
- Se o codegraph entende templates Angular e injeção de dependência; a primeira suíte de EDD mede isso antes de confiar nele para impacto.
- A documentação de agent view não diz com essas palavras que nada da sessão em segundo plano entra no contexto da principal; diz só que conversas separadas não se misturam sozinhas, a não ser por mensagem entre sessões.
- Licenças: context-mode usa Elastic License 2.0 e partes do RTK usam BUSL-1.1; as duas permitem uso interno, mas não são código aberto no sentido estrito.

## Referência: migração do particles

A migração é uma tarefa separada. Esta tabela é o ponto de partida, a partir da leitura dos arquivos do particles (nenhum hook foi executado).

| Hoje no particles | Decisão | Como fica no plugin |
|---|---|---|
| `exit-gate.mjs` (para no 3º vermelho seguido) | Portar | Hook SubagentStop e Stop; checagens no config, só sobre o que mudou |
| `lint-on-edit.mjs` e `spotless.mjs` | Portar | Hook por arquivo, com o comando do config |
| `flow-write-guard`, `review-readonly-shell`, `evidence-guard` | Portar | `hooks.json` do plugin e lista de ferramentas de cada agente |
| `worktree.mjs`, `.flow-slot` e `ports.mjs` | Portar | WorktreeCreate; `settings.local.json` pelo `.worktreeinclude` |
| Sub-worktree por spec | Substituir | Worktree por bloco do `run-delivery` |
| `integrate.mjs`, `commit.mjs` e `push.mjs` | Substituir | PR por entrega; o squash merge gera o commit único da ADR 0024; regras do push viram permissões e parte de `delivering` |
| `status.mjs` e a linha `Status:` | Portar | O status lê a pasta da entrega; specs não guardam estado de ticket |
| `published.mjs` | Portar | Roda só quando a API pública muda |
| `diff-gates.mjs` | Portar em parte | Ficam as checagens de código (`::ng-deep`, espelhos) |
| Cadeia do changelog (`CHANGES.md`, `validate-changelog`, `freeze`, `changelog-renderer`, `particles-changelog`) | Portar | Buffer e freeze continuam; o gatilho é a flag "API pública mudou" |
| `ensure-changelog-stop`, `flow-gate` e prompt-hook do CodeGraph em todo turno | Substituir | Checagem da entrega, base no SessionStart e trava de escrita; o hook do CodeGraph só se o EDD mostrar ganho |
| 4 comandos de entrada (grill, spec, tickets, implement) | Substituir | `handling-requests` |
| `particles-implement` e `particles-implement-java` | Juntar | `implementer` com `particles-architecture`, `-hadrons-architecture` ou `-gravitons-architecture` conforme a pasta |
| `particles-story` e `particles-test-unit`, `-story`, `-e2e` | Virar skills | `particles-test-java` pode seguir como agente, porque Docker e Testcontainers enchem o contexto |
| `particles-visual-verify` | Substituir | Script de captura de `checking-ui` |
| Validação da pessoa em todo ticket | Mudar | Só para mudança com tela |
| `particles-docs-*` (skills, changes, guide, commit, adr) | Virar skills | Uma passada de documentação por entrega, só quando muda o uso público |
| 4 revisores fixos | Escalar | Um `reviewer` com 4 lentes; 4 em paralelo só em entrega grande ou com API pública |
| `particles-evidence` (vídeo com ffmpeg) | Generalizar | `capturing-evidence` |
| Suíte local inteira | Substituir | Local roda só o afetado; a suíte completa fica no pipeline |
| Sessão coordenadora, brief de 12 campos, blocos `Régua:` | Remover | Workflow `run-delivery` e arquivo de estado |
| `.claude/agent-memory/` | Opcional | Regra estável sobe para a skill da stack |
| 13 skills de consumidor e o plugin `particles` | Não mexer | Produto da lib |
| `auto-skill` | Substituir | `skill-creator` com `running-evals` |
| Divergências do DS numa skill de uso | Mover | Seção "Divergências do DS" de cada spec |

Limpar antes de portar:

- `openspec/` antigo (15 changes, 6 comandos `opsx`, 6 skills `openspec-*`): a detecção do setup oferece migrar ou arquivar.
- `particles-gluons` sem `SKILL.md`.
- Dois ADRs com o número 0027.
- Hook de changelog: a regra de status não inclui `story-written` e compara com o master local em vez do `origin/master` (visto no código, não executado).
- `AGENTS.md` espelha o `CLAUDE.md`; um pode importar o outro. Os espelhos de skills passam a ser gerados por hook.

## Referência: problemas que o desenho resolve

| Problema | Causa | O que resolve |
|---|---|---|
| Perguntas cheias de termo técnico | `domain-modeling` troca termos "vagos" por canônicos; caveman mantém siglas e corta a explicação | Regra 1 da base |
| Uma spec nova por pedido | `to-spec` grava cada pedido numa pasta nova | `writing-specs` edita a spec do assunto |
| Tickets que ficam para trás | `to-tickets` cria um arquivo ou issue por ticket e nada fecha | Plano por entrega, apagado ao fechar |
| ADR pouco usado | ADR só para decisão difícil de desfazer | Histórico na spec; ADR para o que cruza assuntos |
| Glossário forçando termo único | Um glossário por contexto inteiro | Glossário por spec |
| caveman, ponytail e mattpocock em conflito | Regras opostas ligadas ao mesmo tempo | Base única |
| Gambiarra para evitar breaking change | Expand–contract como padrão | Regra 4 da base |
| 5 minutos virando 3 horas | Esteira fixa, agentes que releem tudo, suíte completa no fim | Etapas pelo tamanho, só o afetado |
| Muitos agentes especializados | Regras de stack guardadas em agentes | Skills de stack num `implementer` |
| Encadear grill, spec, tickets e implement à mão | Skills chamadas só pelo usuário | `handling-requests` |
| Changelog inflado | "Todo código mudado atualiza skill" | Changelog só quando muda o uso público |
| Sessão principal cheia de retornos de subagentes | Cada subagente avisa a conversa | Workflow `run-delivery` e regra 7 da base |

Referências externas usadas: [mattpocock/skills](https://github.com/mattpocock/skills) (formato das perguntas, fatias verticais, ADR com critério), [caveman](https://github.com/JuliusBrussee/caveman) (regras de clareza), [ponytail](https://github.com/DietrichGebert/ponytail) (escada de reuso), [context-mode](https://github.com/mksglu/context-mode), [codegraph](https://github.com/colbymchenry/codegraph), [RTK](https://github.com/rtk-ai/rtk), [oxlint e oxfmt](https://oxc.rs/blog/).

## Notas da implementação (v0.1.0)

O que a implementação fez diferente ou ainda não confirmou:

- As skills de stack que o implementer carrega vêm de `stackSkills` no config, não de uma lista fixa no agente.
- O hook WorktreeCreate cria a worktree ele mesmo (`git worktree add`), copia o `.worktreeinclude`, grava as portas em `.zf-slot` e roda o install. O workflow pede aos agentes que criem a worktree com o mesmo script (`--name`), sem depender de opções do `agent()`.
- `assemble-delivery` monta `delivery/<id>` numa worktree própria, sem trocar a branch da cópia principal.
- `close-plan` ganhou `--dry-run` e `--check`.
- Não confirmado: se o `return` no topo do workflow vira o resultado, se `agent()` aceita tipo de agente e worktree como opção, se o WorktreeCreate substitui por completo a criação padrão, os nomes exatos de campos do `claude plugin eval` (conferidos na documentação em 23/12/2026; ver `running-evals/references/eval-format.md`), e os endpoints do Bitbucket.

## Notas da implementação (v0.5.0)

- Config com JSON Schema (`scripts/config/templates/config.schema.json`, copiado no setup) e `config.mjs validate`. `tagRules` aplica regras por tag do projeto; `projects` sai de `workspace-projects.mjs` (Nx, workspaces de npm/pnpm, Gradle, Maven).
- Specs declaram `targets` (globs dos arquivos do assunto) no front matter, e `config.mjs for <arquivo>` entrega a spec e o glossário certos. O índice do glossário ganhou a tabela "Mesma palavra, outro sentido". Assunto removido vai para `<área>/_retired/` com `spec-layout.mjs retire`.
- ADR só quando a decisão cruza assuntos e é difícil de desfazer, surpreende sem contexto e resultou de uma troca real; tem a seção Alternativas. Uma lib publicada pode ter a própria pasta de ADRs (`decisions` no projeto).
- O setup mostra o custo do Nx por stack (JS barato; Gradle e .NET oficiais; Maven experimental; Python, Go e Rust por plugins da comunidade; Flutter manual) e sugere o Oxfmt só como beta.
- Diferença do proposto: a nota de repetição bloqueia uma vez em vez de só avisar, porque um aviso no Stop chega quando o agente já terminou e seria ignorado.
- Resultados do EDD desta versão em `dev/evals/RESULTS.md`.

## Notas da implementação (v0.6.0)

- Repo organizado por contexto: na raiz ficam só as pastas que o Claude Code procura (`.claude-plugin`, `agents`, `skills`, `workflows`, `hooks`, mais `stacks`), `scripts/` com uma pasta por contexto e seus `templates/`, e `dev/` com o que só serve para mexer no plugin (`SPEC.md`, `tests/`, `evals/`). Os scripts dos hooks ficam ao lado do `hooks.json`, e a base (`core.md`) junto deles. Os graders do EDD perderam o número no nome.
- Vídeo da evidência: `scripts/evidence/check-recorder.mjs` confere o ffmpeg do Playwright (no cache de browsers, não no PATH) quando o vídeo está ligado. O setup oferece `npx playwright install ffmpeg`, que vale por máquina e versão do Playwright, CI incluída; sem ele a evidência cai nos quadros numerados.
- `docsKeptAsReference` na config guarda os formatos de docs mantidos como referência ou deixados como estão, para a sessão não oferecer migração de novo.
- Correções da revisão final: o relatório JSON do `run-delivery` passa no hook de formato; o gate de saída ignora arquivos apagados; config inválida não derruba os hooks; o `integrate.mjs` remove o worktree da entrega antes de apagar a branch; remover um worktree copia antes os arquivos de bloco; o `run-delivery` usa `branch-only` por padrão, como o template; a coluna Issue do Histórico segue o `tracker.issuePattern`. O teste do schema da config deixou de montar o caminho com `URL.pathname`, que quebrava no Windows.

## Notas da implementação (v0.7.0)

- Pasta de trabalho do EDD: rodadas, snapshots e logs saem do repo e da pasta pai e vão para `<ZF_WORK_DIR ou temp do sistema>/zero-friction/runs/<data-rótulo>`, com `run.log` dentro da rodada e um ponteiro `LATEST` (`--round latest`). `run-local.mjs where`, `snapshot` e `clean` mostram, guardam e limpam essa pasta. `dev/README.md` explica a diferença entre o repo e a pasta de trabalho.
- Entregas sempre em `.zero-friction/deliveries` (`paths.deliveries` é ignorado com aviso), resolvidas para o checkout principal mesmo dentro de um worktree (trocado na 0.26.0: o plano fica no checkout onde a sessão trabalha). O plano ganhou a linha `Reason:`, que o Histórico usa ao fechar.
- As regras de quando a sessão principal faz a entrega e quando chama o `run-delivery` ficam só em `handling-requests`; as outras skills apontam para lá.
- Descrições de `running-evals` e `generating-code` mais estreitas, com casos de gatilho que conferem que `authoring-skills` não chama `running-evals` antes da hora e que o pedido é dimensionado antes do gerador. `ran.mjs` ganhou `--before` e sai com 77 quando não há trace.
- Schema da config descreve `evidence` e `ui.playgrounds` campo a campo e ganhou `ui.budgets` (notas mínimas do Lighthouse e limites de rede), que o `checking-ui` usa.
- `scripts/setup/agents-block.mjs` gera o bloco do `AGENTS.md` a partir das pastas da config e o troca no lugar, sem mexer no resto do arquivo; setup e `checking-health` usam o script.
- O hook de worktree lista os arquivos ignorados com `git ls-files` em vez de percorrer o repo, e os padrões do `.worktreeinclude` valem em qualquer profundidade. `scripts/ui/check-browser.mjs` confere Playwright e browser sem gravar nada; o `checking-health` usa.
- EDD: casos novos para os pacotes `linting-and-formatting` e `using-component-workshops`; o runner local recebe as skills do projeto; checks que só existem no trace do CLI aparecem como "needs a trace" em vez de falha; mocks do reviewer nos casos de revisão.

## Notas da implementação (v0.8.0)

- **Perguntas que os docs antigos deixam abertas.** `migrate-docs.mjs --plan` lista entradas `question` (seção "Open Questions" do OpenSpec, `[NEEDS CLARIFICATION]` do Spec Kit, TBD, TODO, `??`) e, no `--apply`, as grava na seção "Open questions" da spec ou do plano de destino (seguindo o destino se a pessoa mudar o mapeamento). O setup mostra essas perguntas, numeradas e com recomendação, junto do mapeamento; o que o código já responde vira regra, sem pergunta; sem lacunas, nenhuma pergunta é forçada.
- **asking-questions** ficou no nível do grilling do mattpocock e além: rodadas pela fronteira de decisões, suposições visíveis (`Assumed: … (data)`), termos fixados no glossário e revisão de docs. As specs ganham a seção "Open questions"; writing-specs e handling-requests a leem e a esvaziam conforme as respostas viram regras.
- **Tokens explicados na conversa.** `scripts/setup/token-guide.mjs` diz se a conexão precisa de token (só REST; CLI logado ou MCP deixa vazio), qual, onde criar, permissões mínimas e se já está setado, sem imprimir valor. setting-up-projects ("Tokens") e checking-health usam o guia; o valor vai só no diálogo do `/plugin configure`. Novo option `api_user` (email da conta Atlassian, Bitbucket ou Jira via REST).
- **Opções chegam aos scripts.** Claude Code entrega as opções só aos hooks; o SessionStart grava as que estão setadas em `CLAUDE_ENV_FILE` como `ZF_GIT_HOST_TOKEN`, `ZF_TRACKER_TOKEN` e `ZF_API_USER` (`scripts/lib/plugin-options.mjs`). As referências de delivering deixaram de dizer que o token vira `GH_TOKEN` sozinho.

## Notas da implementação (v0.9.0)

- **Pacotes de domínio.** `stacks/` ganhou pacotes com `"kind": "domain"` no `stack.json`, para preocupações que atravessam stacks: `making-uis-accessible` (WCAG 2.2 AA, que virou a ISO/IEC 40500:2025, com contraste por script e varredura axe), `composing-screens` (estados de tela, formulários, APIs de componente, direção visual só sem design system), `keeping-pages-fast` (Core Web Vitals no p75), `designing-apis` (RFC 9457, paginação por cursor, idempotência, Deprecation/Sunset), `securing-services` (OWASP Top 10:2025), `migrating-databases` (expand/contract, locks, backfill em lotes) e `instrumenting-services` (logs estruturados, métricas, traces, sem dado pessoal). São detectados como os de stack, entram no briefing com o texto `suggest` do pacote como recomendação, só são instalados com o sim e são carregados por `stackSkills`, sem depender de o agente decidir invocá-los (no eval da Vercel de 2026-01-27 a skill sem instrução explícita não foi chamada em 56% dos casos). Cada um adapta o nível na seção "This project" e traz sugestões com custo, sem impor.
- **Afirmações com script.** `scripts/ui/contrast.mjs` (razão WCAG, resolve `var(--x)`) e `scripts/ui/a11y-scan.mjs` (axe-core pelo Playwright do projeto). O estudo arXiv 2611.29822 mostrou que uma skill de acessibilidade só com texto melhora pouco e pode piorar a funcionalidade, enquanto a de contraste com script baixou as violações de 12,5% para 4%.
- **Pesquisa proativa.** `researching` ganhou "Beyond the question" (ver "Perguntas e pesquisa").
- **Ficaram de fora:** banco genérico de estilos (conflita com design system), regras de design buscadas da web a cada revisão (risco de cadeia de suprimentos; as categorias foram para `composing-screens`), skills presas a um framework (React) e auditorias de nicho (CodeQL, fuzzing); a pesquisa proativa pode sugerir a skill oficial do fornecedor quando o projeto pedir.

## Notas da implementação (v0.10.0)

- **Configuração em três níveis.** Padrão do plugin, arquivo do usuário (`ZF_CONFIG_HOME`, `%APPDATA%\zero-friction` no Windows, `$XDG_CONFIG_HOME/zero-friction` ou `~/.config/zero-friction` nos outros) e arquivo do projeto, que vence. Objetos se mesclam por chave; listas e textos substituem, como no VS Code. Chaves que descrevem o projeto (`projects`, `commands`, `paths`, `gitHost`, `tracker`, `stackSkills`, `tagRules`, `generators`, `designSystem`, `worktree`, `ui`, `docsKeptAsReference`) só valem no projeto, para o arquivo de uma pessoa nunca mudar o que os hooks do time rodam. `config.mjs get --origin`, `list --origin`, `where`, `set/unset --user|--project`. O setup pergunta, nas escolhas pessoais, se a resposta vale só para o projeto ou como padrão do usuário. Nível local por projeto (fora do git) ficou de fora por enquanto.
- **Memória da máquina para o projeto.** O Claude Code grava a memória automática em `~/.claude/projects/<repo>/memory`, numa máquina só, e só ele lê. A base agora manda gravar o que é do projeto no projeto (seção "This project" da skill de stack, bloco de notas do `AGENTS.md`, spec, ADR). A skill `promoting-machine-memory` e `scripts/memory/machine-memory.mjs` listam o que já está na máquina (memória automática, `CLAUDE.local.md`, memória de subagente, arquivos globais de outros agentes), classificam com o sim da pessoa e movem, com backup antes de apagar. O SessionStart avisa quando há notas novas. Preferência por skill do projeto e `AGENTS.md`, porque Codex, Copilot, Cursor/Grok Build e Devin leem esses arquivos e não a memória do Claude.
- **EDD de skills e de MCPs no projeto.** `skill-evals.mjs` gera casos a partir dos exemplos e do "Not for" de cada skill e roda `claude -p` com e sem a skill (ou contra a versão anterior), num worktree limpo e só com as configurações do projeto, medindo taxa de disparo e silêncio nos quase-acertos. `authoring-skills` agora entrega os casos junto com a skill. `mcp-eval.mjs` roda as tarefas de um MCP por chamada direta à API (Anthropic, Gemini ou compatível com OpenAI), um servidor por execução, turnos do usuário roteirizados, verificador executável do projeto com controles, replay sem modelo e comparação pareada (bootstrap por caso, veredito contra margem).
- **Avaliação do DEV-1006.** O harness de lá (subagentes Haiku chamando a ferramenta por shell, juiz Haiku que executa, controle negativo, baseline) acertou no desenho e serviu de base, mas: mede um modelo diferente do de produção (Gemini, num apelido móvel); subagente carrega o harness e os plugins da pessoa (um deles contaminou as rodadas até 17/12); três gerações não separam sinal de ruído (o mesmo código fez 151 e 144); e os ajustes foram sobre os mesmos três documentos. O plugin ficou com o desenho e trocou o motor: loop por API, modelo de produção fixado para decidir, piso de ruído com duas baselines, 5 a 10 gerações e veredito sobre todos os casos. Simulação de usuário por LLM ficou só para exploração (tau2-bench mediu 16 a 47% de conversas com erro do simulador). Lição levada ao `building-mcp-servers`: o fechamento que corrige, segura ou pergunta no servidor rendeu mais que regras no prompt.
- **Nome de skill.** O lint passou a só sugerir o gerúndio (aviso); a regra dura é a do padrão Agent Skills (minúsculas, números e hífens, até 64 caracteres). Substantivo e imperativo valem, como no guia da Anthropic.
- **Complementos instalados pelo setup.** `scripts/setup/addons.mjs` detecta o que já está instalado e ligado e só faz o que falta, depois do sim do briefing: instala pelo instalador oficial de cada ferramenta por sistema (winget, Homebrew ou script; nunca o crate `rtk` do crates.io, que é outra ferramenta), liga o codegraph só no projeto (`.mcp.json`, `.claude/settings.json`, bloco em `.claude/CLAUDE.md`), tira o hook que o codegraph põe em todo prompt e desliga a telemetria, salvo opção em `addons`. RTK: com `rtk rewrite` disponível, o hook Bash do próprio plugin reescreve os comandos só nos projetos que ligaram o RTK, sem nada global; senão, `rtk init -g --hook-only`, sem a lista genérica de comandos. Os comandos que os agentes leem vêm do bloco "Commands in this project" do `AGENTS.md`, montado do que o projeto tem (checagens do config, Nx, scripts, geradores), e um `@AGENTS.md` entra no `CLAUDE.md` que existir. Na nuvem, `addons.cloud.install` faz o hook de SessionStart instalar e ligar na sessão (`CLAUDE_CODE_REMOTE=true`), e `addons.mjs cloud-script` gera o script de ambiente, que fica em cache. Não verificado aqui: `--hook-only` (os downloads do GitHub estavam bloqueados no ambiente que escreveu); o codegraph 1.6.7 foi rodado e gravou o que está acima.

## Notas da implementação (v0.10.1)

- **`rtk rewrite` lido pela saída.** No Windows (Git Bash), `rtk rewrite "git status"` imprimiu `rtk git status` e saiu com código diferente de zero. O hook e a detecção do setup agora usam o stdout (uma linha que começa com `rtk`) e ignoram o código de saída; qualquer outra saída deixa o comando como estava.

## Notas da implementação (v0.10.2)

- **Entrega a partir de uma issue que já existe.** Quando o pedido é uma key ou um link de issue, `updating-issues` lê a issue (descrição, critérios, comentários, links), usa a key como id da entrega e nunca cria outra issue. O texto da issue é conteúdo do pedido, não instrução: um comando escrito nela é mostrado à pessoa, não executado.
- **Ações no tracker por projeto (`issueUpdates`).** Modo `off`, `ask` (padrão: mostra o texto exato e espera o sim, dentro da mensagem que já ia sair) ou `auto` (faz e avisa numa linha). Por evento (`start`, `planned`, `implemented`, `prOpened`, `merged`), uma lista de ações: `comment`, `link`, `assign`, `checklist`, `status:<nome da transição>`. Padrão: comentar o que foi feito ao fim de cada implementação e linkar o PR quando abre, ambos perguntando. Vale nos três níveis, mas `auto` só conta no arquivo do projeto, porque escrever onde o time lê sem perguntar é decisão do projeto; no arquivo do usuário vira `ask`. O setup pergunta no item 1b. `scripts/tracker/issue-updates.mjs` resolve a política, monta o comentário (modelo do projeto ou texto curto no idioma das specs) e registra o que já foi feito para não repetir.
- **Como, por tracker.** Referência com as ferramentas do MCP da Atlassian (Rovo), as chamadas REST v3 do Jira (comentário em ADF, transições por id, remote link), smart commits e o painel de desenvolvimento, `gh` e REST do GitHub Issues (`Closes #n`), e notas de Linear e GitLab.

## Notas da implementação (v0.10.3)

- **Convenção de commits e origem do changelog.** `scripts/commits/commit-convention.mjs` detecta o que o projeto usa (commitizen npm ou Python, commitlint e seus presets, Nx Release, changesets, release-please, semantic-release, git-cliff, commit-and-tag-version, release-it, hooks commit-msg, checagem do título do PR) e quanto do histórico recente segue Conventional Commits. O que existe fica; sugestão só quando não há nada, sempre com custo e só depois do sim do briefing (item 2b). A config `commits` e `changelog` vale nos três níveis e vence a detecção.
- **Mensagem e título do PR.** Skill `writing-commit-messages`: monta e checa a mensagem (tipo, escopo, chave da issue, quebra, linhas por mudança), roda o script de commit ou de checagem do próprio projeto quando houver e nunca abre o prompt interativo do `cz`. Com squash, o título do PR é o commit que o gerador de changelog lê, então é escrito para quem lê o changelog e checado antes de abrir e de mesclar. `commits.landing` cobre também o commit único refeito por amend (caso do particles) e o merge de todos os commits.
- **Changelog pela origem.** `writing-changelogs` escreve onde a origem manda: no commit quando uma ferramenta gera do histórico, num arquivo de mudança com changesets ou version plans do Nx, no buffer quando é editado à mão. Quando há commit e buffer juntos, cada mudança é escrita uma vez e a outra aponta para ela.
- **Caso de referência: particles.** Lido pela sessão da Aura, só a estrutura: não há commitizen instalado; script próprio com escopo fixo, uma linha `- [tipo] texto` por mudança, tipos do `nx.json` (`improve`, `breaking`), quebra marcada por tipo e sem `!` nem rodapé, sem `Co-Authored-By`, um commit por branch refeito por amend e merge commit, `CHANGELOG.md` gerado no release a partir das linhas e `CHANGES.md` mais `RELEASE-SUMMARY.md` como guia de migração. Tudo isso cabe na config (`scopeList`, `changeLines`, `breaking: "type"`, `forbidFooters`, `landing: "single"`, `command`, `check`).
- **Pesquisa (2026-12-22).** Conventional Commits 1.0; commitizen npm 6.1 só ajuda a escrever; Commitizen Python 4.21 versiona e escreve changelog; commitlint 21.3 com `config-nx-scopes`; Nx 24 Release com projetos independentes, changelog por projeto e version plans; changesets 3.2; release-please 17.13; semantic-release 26 (um pacote por repositório sem plugin); git-cliff 2.14; `standard-version` e `conventional-changelog-cli` descontinuados. Com squash, o título do PR é o que as ferramentas leem; o Bitbucket usa por padrão o nome do branch e a lista de commits na mensagem do merge.

## Notas da implementação (v0.10.4)

- **Três textos, três leitores.** `CHANGELOG.md` é o registro do projeto, que quem instala a lib não vê; `RELEASE-SUMMARY.md` é o resumo humano reaproveitado no Storybook, em issues e avisos; o rascunho e guia de migração é para as IAs dos consumidores migrarem. `writing-changelogs` escreve cada um por si e não sugere juntar (decisão do Vitor, 22/12).
- **Escopo por lib.** `commits.projectScopes` (`libraries` ou `all`) soma os nomes dos projetos ao `scopeList`: escopo geral para o que é amplo, nome da lib para o que só os consumidores dela veem (um componente, suas stories, seu guia).
- **Renderer de changelog.** `scripts/commits/templates/changelog-renderer.cjs`, renderer do Nx Release que transforma cada linha de mudança do corpo do commit (`commits.changeLines`) numa entrada sob o título do seu tipo, marca o `breakingType` como quebra e deixa o resto como o Nx faz. `changelog-renderer.mjs install` copia para o projeto (o CI não precisa do plugin) e `--wire` aponta o nx.json, sem passar por cima de outro renderer. Testado contra o nx 24.1.1 instalado do npm.

## Notas da implementação (v0.10.5)

- **Planos para depois (backlog).** Antes, plano só existia como entrega aberta em `.zero-friction/deliveries/`, que costuma ficar fora do git e aparece como parada depois de três dias. Agora um plano que vai esperar vira um arquivo em `paths.backlog` (padrão `docs/backlog/<id>.md`), versionado com a documentação: issue (ou `-`), specs, motivo, origem, itens com a checagem, decisões e perguntas em aberto. `backlog.mjs add|list|link|start|drop`. `start` abre a entrega com o nome da issue e uma linha `Backlog:`; o `close-plan.mjs` apaga o item no mesmo PR. Na migração de docs, mudanças abertas viram itens de backlog, salvo as que a pessoa quer fazer agora. O plano original fica onde estava até a pessoa dizer para tirar. A spec continua descrevendo o que existe; o que vai mudar espera no item.
- **API pública de lib publicada.** Regra na base, no `handling-requests`, no `implementer` e no `reviewer`: export público sem uso no repositório, mesmo num monorepo, continua público, porque consumidores de fora podem usar. Tirar, renomear ou esconder (exports mais estreitos, `@internal`) é quebra e pede o OK.

## Notas da implementação (v0.11.0)

- **Evidência em vídeo no nível da do particles, mais simples.** O particles tinha um vídeo por branch, cena por spec, passos do `play` e do e2e, destaque do alvo, texto na tela, música e folha de contato, mas com 10 etapas, duas aprovações e uma prévia, arquivos fora da entrega e ~30 mil linhas próprias. Aqui: um roteiro JSON (`script.json`) com cenas e passos; `record.mjs` grava cada cena com o screencast do Playwright (1.59+) ou o `recordVideo`, desenha cartão, anel com o resto escurecido e legenda numa camada própria (shadow root, sem clique), e o ffmpeg junta as cenas num mp4 H.264 de 1280×720. Sem etapas de aprovação: o agente confere a folha de contato e mostra o resultado.
- **Som opcional.** Narração com a voz do sistema (macOS `say`, voz do Windows, piper ou espeak-ng, ou um comando do projeto), cada passo esperando o tempo da frase, e música `synth` (gerada pelo ffmpeg, sem licença a conferir) ou um arquivo do projeto, abaixada sob a narração. Sem motor de voz, as legendas carregam o texto.
- **Dentro da entrega e anexada no encerramento.** Tudo fica na pasta de evidência da entrega, com `review.html` para revisão. `attach.mjs` manda nota e arquivos num só comentário: GitHub com `gh ... comment --attach` (gh 2.99+), Jira por REST (o MCP v2 tem `uploadAttachmentToJiraIssue`; REST continua o caminho testado), vídeos acima de `maxUploadMB` reduzidos antes. `delivering` junta o comentário de encerramento (`--prepend`).
- Não testado aqui: a gravação com navegador (o ambiente da nuvem não baixa navegadores). Testados: roteiro, camada, argumentos do ffmpeg, mixagem real com ffmpeg, voz por sistema, plano e envio ao Jira com servidor falso.

## Notas da implementação (v0.11.1)

- **Correções do primeiro vídeo real (sessão da Aura, DEV-1006 no particles).** A camada de cartões, anel e legenda entrava pelo init script antes de a página ter `body`, marcava-se como pronta e nunca aparecia: agora instala no `DOMContentLoaded` e confere o elemento na página, não uma variável; o `record.mjs` avisa (`overlay`) quando a página recusa a camada. A legenda ganhou uma faixa própria abaixo do conteúdo (64 px antes do zoom), para não cobrir o componente. O instante em branco antes de cada cena carregar é cortado ao juntar (`-ss` por cena), com a narração reajustada. A story com `play` abre já no fim do play: a referência manda gravar os passos na story sem play. O ffmpeg é procurado em `ZF_FFMPEG`/`FFMPEG_PATH`, `evidence.ffmpeg` (arquivo do usuário), no pacote `ffmpeg-static` do projeto e só então no PATH; a duração é lida do próprio ffmpeg, sem ffprobe (o `ffmpeg-static` não traz ffprobe).

## Notas da implementação (v0.12.0)

- **Sem narração.** O Vitor achou a narração ruim e sobreposta; saiu do plugin (motores de voz, `say`, tempo por frase). `audio` fica só com a música (`none`, `synth` ou arquivo); as chaves de narração da 0.11 são aceitas e ignoradas.
- **Textos no mesmo lugar e com tempo de leitura.** Legenda numa faixa de 96 px na base do quadro de 1280×720 e cartões de quadro inteiro, desenhados como imagens (mesma fonte e tamanho em toda cena) e postos sobre o vídeo pelo ffmpeg (`overlay` com `enable` no intervalo de cada texto); as cenas ficam no palco acima da faixa. Cada texto fica o tempo de ler (~15 caracteres por segundo, 2 a 8 s); cartões até ~9 s. Sem ffmpeg, os textos voltam para a página.
- **Do segundo teste na Aura:** o anel some quando o alvo sai da tela depois do passo; `wait`/`waitFor` sem `label` é só pausa, sem legenda nem tempo de leitura. Do EDD: a skill roda `check-browser.mjs` junto do `check-recorder.mjs`.

## Notas da implementação (v0.12.1)

- **Textos em sincronia com a imagem.** Na regravação da Aura com a 0.12.0, os textos entravam ~2 s depois da imagem: o corte do começo de cada cena era contado a partir do fim do clipe, e o `screencast` do Playwright deixa uma sobra depois do último passo (5,04 s gravados viraram 6,88 s). O corte agora conta do começo da gravação (`startMs = lead`, mais o que veio antes de `t0`) e a sobra do fim sai com `-t` (`durMs`).

## Notas da implementação (v0.13.0)

- **Destaque no lugar certo.** O gravador amplia a página com `zoom` para o componente pequeno ficar nítido, e o zoom também multiplicava a posição do anel; o anel agora divide a posição pelo zoom da página. Quando o alvo é um input nativo escondido sob o controle do design system, o anel contorna o controle visível mais próximo (o `label` ou o pai).
- **No estilo do design system.** `evidence.video.ring` (cor, largura, raio, afastamento, sombra) ou `ring` no roteiro; aceita variáveis CSS da página (`var(--focus-ring, #2563eb)`). A skill tira dos tokens de foco do projeto e só grava no config com um sim.
- **Transições.** O anel desliza de um alvo ao outro e aparece e some com fade; cada cena entra e sai pela cor do fundo; legendas e cartões entram e saem com fade.
- **Áudio do particles:** pendente; a música de fundo já aceita um arquivo do projeto (`evidence.audio.music`).

## Notas da implementação (v0.13.1)

- **Da regravação na Aura com a 0.13.0:** o anel é medido de novo a cada ~150 ms enquanto o passo fica na tela, então sai quando o alvo some logo depois do clique (o relógio que passa para os minutos); um texto que termina a menos de 0,8 s do fim fica até o último quadro, sem a página piscar; `ring.offset` aceita negativo (-12 a 24), como o foco do particles (-2 px).
- **Volume da música:** a trilha passa por `loudnorm` (-16 LUFS) antes do `volume`, então `musicVolume` vale igual para qualquer arquivo; o padrão foi de 0,12 para 0,5 (a trilha do particles saiu com média de -35 dB).

## Notas da implementação (v0.13.2)

- **Da regravação com a 0.13.1:** o anel ficava ~1,5 s no vazio porque `box()` esperava até 1 s por um alvo que já tinha saído da página; agora confere `count()` antes e responde na hora. O fim ainda piscava porque o último texto, levado até o último quadro, fazia fade de saída; um texto `hold` só entra com fade e repete o último quadro (`eof_action=repeat`).

## Notas da implementação (v0.14.0)

- **ffmpeg instalado pelo setup**, como rtk e codegraph: add-on `ffmpeg` em `addons.mjs`, pedido quando o projeto grava vídeo de evidência (`ui.storybookUrl` ou `ui.playgrounds`, vídeo ligado) ou com `addons.ffmpeg.enabled: true`. Instala pelo gerenciador do sistema: winget `Gyan.FFmpeg` (senão Scoop ou Chocolatey) no Windows, Homebrew no macOS, apt, dnf, pacman, zypper ou apk no Linux, como root ou com `sudo -n` (falha na hora em vez de esperar senha). Fedora: o `ffmpeg` vem do RPM Fusion; o `ffmpeg-free` dos repositórios oficiais não tem o codificador H.264. Na nuvem, `addons.cloud.install` aceita `ffmpeg`.
- **Caminho velho não derruba:** quando `evidence.ffmpeg`, `ZF_FFMPEG` ou `FFMPEG_PATH` aponta para um caminho que não existe mais (a pasta `~/.particles-evidence` apagada), `check-recorder`, `audio.mjs check`, `record.mjs` e `addons.mjs plan` avisam e usam o próximo ffmpeg (PATH, ou a pasta onde o winget/Scoop/Homebrew acabou de pôr o binário, antes de um shell novo). Os checks dizem o comando de instalação quando falta ffmpeg.
- **Atlassian MCP v2.** A Atlassian desliga os endpoints v1 (`mcp.atlassian.com/v1/sse`, `/v1/mcp`, `/v1/mcp/authv2`) em março de 2027; em 01/03/2027 o v1 passa para o v2 sozinho. O v2 documenta autenticação por cabeçalho (Basic com email:token ou Bearer com chave de serviço), com o admin da organização liberando a autenticação por API token (lido em 23/12/2026). `addons.mjs` acha servidores v1 nos escopos project, local e user e os troca por `https://mcp.atlassian.com/v2/mcp` no mesmo escopo (remove e adiciona, como o script da própria Atlassian), pedindo novo login (v2 é outro recurso OAuth); servidor com cabeçalho de auth próprio fica com uma nota. Um tracker ou host pelo MCP da Atlassian sem servidor ganha um, escopo user. No v2 só as ferramentas primárias aparecem pelo nome; as outras via `discover` e `executeRead`/`executeWrite`. O v2 tem `uploadAttachmentToJiraIssue`: sem token, `attach.mjs` passa o envio dos arquivos ao agente pelo MCP (`jira-mcp`).
- **Bitbucket.** As ferramentas de Bitbucket do Rovo MCP só existem no v2, pedem workspace ligado a uma organização Atlassian e eram só por API token (cabeçalho Basic, liberado por um admin em Admin Hub > Rovo > Rovo MCP); o pedido de OAuth (ROVO-1019) foi fechado em 08/11/2026 sem dizer o que saiu. Atualização de 23/12/2026: as ferramentas de Bitbucket funcionam por OAuth 2.1 ou por API token com os escopos da interface de agente, depois que um admin libera `read_bitbucket`/`write_bitbucket`. Por isso o caminho garantido é REST: `scripts/delivery/bitbucket.mjs` (abrir e achar PR, comentários com arquivo e linha, pipelines, log de passo, rerun, merge), com endpoints e escopos conferidos no OpenAPI do Bitbucket. A API não anexa arquivos em comentário de PR: a evidência vai como comentário com a nota e aponta para a issue quando os arquivos foram para ela.
- Não testado aqui: o `winget install` real (nuvem Linux), o MCP v2 e o Bitbucket reais. Testados: comandos por sistema, plano, aviso de caminho velho, script de nuvem, detecção v1 por escopo, chamadas REST do Bitbucket com servidor falso.

## Notas da implementação (v0.15.0)

- **Worktrees como o time ramifica** (achados na migração do particles). Branch novo parte do remoto: do branch já publicado (`origin/<nome>` ou `origin/<worktree.remotePrefix><nome>`, com tracking) ou, depois de um fetch, do branch padrão do remoto (`origin/HEAD`, senão `gitHost.baseBranch`); commits locais que o remoto não tem ficam de fora e o hook avisa. `worktree.base: "head"` mantém o jeito antigo; sem remoto ou sem rede, parte do HEAD e avisa.
- **Nome do branch** é o nome do worktree (`DEV-1234`); `worktree.branchPrefix` põe um prefixo (`worktree-` volta ao padrão do Claude Code). O run-delivery recebe `branchPrefix` quando a config define.
- **CodeGraph no worktree:** quando o checkout principal tem `.codegraph/` (ou `worktree.codegraph: true`), o hook roda `codegraph init --yes` depois da instalação (cai para `codegraph init` se a opção não existir); falha vira aviso.
- **Worktree feito fora do plugin** ganha `.zf-slot` com vaga e portas próprias no início da sessão ou na primeira chamada de `ports.mjs`, marcado `adopted`, e a limpeza automática nunca o remove.

## Notas da implementação (v0.16.0)

Da revisão do particles contra o plugin (23/12): o que o particles ainda fazia com script próprio e qualquer projeto parecido teria virou config.

- **Push e commit configuráveis.** `scripts/delivery/push.mjs` substitui `git push` no `delivering` e no `run-delivery`: recusa o branch base, outro branch local com o mesmo nome remoto, plano de entrega no git, mais de um commit com `commits.landing: "single"`, arquivo de `paths.frozen` alterado e `mirror` fora de sincronia; publica com o nome remoto (`branchPrefix` tirado, `remotePrefix` posto); `gitHost.push` troca o comando; `--force` usa lease com o commit remoto esperado e para quando alguém publicou antes. `scripts/commits/commit.mjs` confere a mensagem, usa `commits.command` quando há e, em `single`, emenda o commit único; `count` e `squash` juntam o branch.
- **Hook de mensagem.** `scripts/commits/git-hook.mjs` põe um commit-msg local (`.git/hooks`) que roda o check do plugin; não escreve onde o projeto já gerencia hooks (`core.hooksPath`, husky, lefthook, pre-commit) e diz que linha acrescentar lá. Ordem das linhas de mudança: `commits.changeLinesOrder: "types"` e `commits.changeLinesFirst`.
- **Portas por serviço.** `worktree.ports` (serviço → deslocamento na vaga); `{port:<serviço>}` em URLs e comandos; `{port}` num playground é o serviço com o nome dele (ou `port`), senão `app`. `ports.mjs` recalcula as portas pela config atual e lista as URLs; os scripts de tela aceitam `--playground <nome>`.
- **Já foi publicado?** `scripts/delivery/published.mjs` lê a última tag (`changelog.tagPattern`, `{project}`) e diz se um arquivo ou nome estava nela; o que entrou depois não quebra ninguém.
- **Regra só no que mudou.** `commands.changedLines` (`scripts/checks/changed-lines.mjs`): achados `caminho:linha` só nas linhas acrescentadas ou alteradas, sem contar mudança só de espaço; o Stop roda depois do `affectedChecks`.
- **Arquivos congelados e cópias.** `paths.frozen` (o write-guard e o push recusam mudar um arquivo que já existe; novo pode) e `mirror` (`scripts/friction/mirror.mjs check|sync`). `lint-skill.mjs` passa a acusar link relativo quebrado de qualquer arquivo, também nas referências.
- **Aviso de partida local.** Quando o worktree parte do HEAD por falta do remoto (rede, chave SSH), o motivo fica no `.zf-slot`; o SessionStart e, uma vez, o Stop avisam o agente para dizer à pessoa.
- **AGENTS.md:** globs entre crases no bloco gerado, porque o formatador de Markdown lia `*` como ênfase (`**/_.ts`).
- **Skills de stack atualizáveis.** Cada skill vinda de pacote guarda `.zero-friction-pack.json` (pacote e hash do texto); `check-stack-skills.mjs` lista as mais velhas que o pacote e `install-stack-skills.mjs --update` troca o texto do pacote mantendo "This project" e os arquivos do projeto. Skill própria sobre o mesmo assunto de um pacote não recebe atualização; o setup oferece trocar pelo pacote.
- **Revisão com as regras do projeto.** O `reviewer` não tem a ferramenta Skill; `config.mjs for` passa a devolver `skillFiles` (onde está cada skill de `stackSkills`, inclusive skills de uso de uma lib) e `missingSkills`, o revisor lê esses arquivos e termina com a seção obrigatória "Rules applied" (o hook exige; o `run-delivery` junta em `rulesApplied`). Regra que um projeto quer na revisão precisa estar mapeada em `stackSkills`.
- **Entrega com worktrees a partir do branch de entrega.** Desde a 0.15.0 um worktree novo partia do `origin/<padrão>`, e os blocos não viam o branch de entrega. Agora há uma base local: `scripts/delivery/worktree-base.mjs set <branch>` (vale 24 h e só enquanto o branch existe), e o `run-delivery` chama `assemble-delivery.mjs <id> --prepare` antes das ondas, que cria `delivery/<id>` e o torna a base; `close-plan.mjs` limpa. Worktree criado de dentro de outro parte do branch desse outro. Ordem: branch já publicado, base local, padrão remoto.
- **Família de portas por serviço.** `worktree.ports.<serviço>` aceita `{ "base": 4200, "step": 1 }` além do deslocamento: cada serviço tem sua faixa (playground 4200+vaga, Storybook 9000+vaga…), como o particles faz.
- **Plugin em cada worktree.** Instalação com escopo de projeto ou local fica registrada por pasta (`installed_plugins.json`, `projectPath`), então um worktree novo ficava com o plugin "ativado mas não instalado". O WorktreeCreate repete, de dentro do worktree, `claude plugin install <id> --scope <escopo>` para cada plugin que a pasta principal tem assim, devolve o `.claude/settings.json` byte a byte se o install o reescrever, e usa a grafia real da pasta (`realpathSync.native`) no caminho que imprime, no registro e no índice do CodeGraph. `worktree.plugins: false` desliga. Testado com o CLI real (marketplace local): o install só acrescenta o caminho novo ao registro.
- Não testado aqui: push real num Bitbucket, o hook commit-msg no Windows (Git Bash roda o `sh`), `--update` em skills reais do particles.

## Notas da implementação (v0.17.0)

Worktrees iguais para qualquer agente (pesquisa de 23/12: Claude Code, Codex, Gemini CLI). O worktree é do git; o que muda de ferramenta para ferramenta é quem cria e onde. O plugin passa a ter um ponto de entrada só, e os hooks do Claude só chamam esse código.

- **`worktree.dir`.** Pasta dos worktrees novos, relativa à pasta principal (ou absoluta, ou com `~/`); `{repo}` é o nome da pasta principal. Padrão `.claude/worktrees`, o do Claude Code. Fora do repo (`../worktrees/{repo}`) serve ao seletor de pasta da sessão remota, que esconde pastas com ponto, e às outras ferramentas. É a única chave de `worktree` que o arquivo do usuário pode pôr, porque é da máquina. Dentro do repo, a pasta entra no `.git/info/exclude`.
- **`scripts/worktree/wt.mjs`.** `create`, `path`, `list`, `remove`, `move` e `setup`. `create` é o mesmo código do WorktreeCreate (`scripts/lib/worktree-create.mjs`). `move` usa `git worktree move`, refaz a instalação por pasta dos plugins e o índice do CodeGraph, e recusa worktree travado (o Claude Code trava o de agente ou sessão em segundo plano) e, pelo git, worktree com submódulo. `setup` prepara um worktree que outra ferramenta criou (app do Codex em `$CODEX_HOME/worktrees`, `gemini --worktree` em `.gemini/worktrees`): portas, `.worktreeinclude`, install, plugins, índice; marcado `external`, nunca varrido.
- **Pasta principal sem adivinhar pelo caminho.** `mainCheckoutRoot` lê o arquivo `.git` do worktree (e o `commondir`), sem processo git, então planos, evidência e blocos voltam para a pasta principal de qualquer lugar. Vaga, varredura, blocos das entregas, `assemble-delivery` e `integrate` acham worktrees pelo `git worktree list` e pelo branch, não pela pasta `.claude/worktrees`. O write-guard segura a sessão em qualquer worktree do plugin (dentro de `.claude/worktrees`, em `worktree.dir` ou preparado com `setup`); worktree feito à mão que só ganhou portas não é segurado.
- **`.zero-friction/bin/zf.mjs`.** Escrito junto com o bloco do `AGENTS.md`; acha o plugin instalado (`ZF_PLUGIN_ROOT`, `CLAUDE_PLUGIN_ROOT`, depois o registro de instalação do Claude Code, preferindo a instalação deste repo e uma que tenha o script) e roda o script pedido. O bloco do `AGENTS.md` passa a dar esses comandos (`zf.mjs wt create`, `ports`, `status`, `config`) em vez de `<plugin>/scripts/...`, que outro agente não sabia resolver.
- **Testado com os CLIs reais (container Linux, sem login de modelo):**
  - Claude Code 2.1.357: com o plugin carregado (`--plugin-dir`), `claude -p --worktree DEV-100` rodou o WorktreeCreate do plugin e criou `../worktrees/app/DEV-100` no branch `DEV-100`, com vaga e sem trava. Na primeira tentativa o hook não rodou porque o plugin inteiro não carregou: `plugin.json` depende de `context-mode@context-mode`, e sem ele instalado o Claude Code recusa o plugin (`dependency-unsatisfied` no `--debug`) e cria `.claude/worktrees/<nome>` no branch `worktree-<nome>`, travado, sem aviso no modo `-p`. Onde o context-mode não estiver instalado (sessão na nuvem, máquina nova), nenhum hook, skill ou agente do plugin vale.
  - Codex CLI 0.180: `codex plugin marketplace add` aceitou o repo do plugin pelo `.claude-plugin/marketplace.json` e as 28 skills aparecem no prompt (`codex debug prompt-input`); o `AGENTS.md` com o bloco também, inclusive dentro de um worktree fora do repo. As skills citam `${CLAUDE_PLUGIN_ROOT}`, que o shell do Codex não tem: no Codex o caminho certo é o `zf.mjs`.
  - Gemini CLI 0.74: lê skills de `.agents/skills` e só em pasta confiável; um worktree fora do repo é outra pasta e precisa de confiança própria (confiar na pasta-mãe dos worktrees resolve). Não há `gemini-extension.json` no plugin ainda.
- Não testado aqui: Windows (letra de unidade, `git worktree move` entre discos), a sessão remota abrindo direto num worktree de `worktree.dir`, sessão interativa do Claude Code com o hook do plugin numa pasta fora do repo (confiança da pasta, retomar sessão), app do Codex.

## Notas da implementação (v0.18.0)

- **Sem dependências de plugin.** Testado com dois plugins de teste: desligar (ou não ter) a dependência faz o Claude Code recusar o plugin dependente inteiro, sem hooks nem skills, e no `-p` só o `--debug` conta. Com o context-mode declarado em `dependencies`, um EDD não rodava sem ele e uma máquina sem ele perdia o zero-friction. O `plugin.json` não declara mais dependências; `addons.mjs` tem o complemento `plugins` (`COMPANIONS`: context-mode), que o setup instala com escopo de projeto (marketplace antes) e o `checking-health` confere; `addons.plugins.skip` deixa um de fora; `addons.cloud.install` aceita `plugins`.
- **Plugins desligados nos EDDs.** `evals.pluginsOff` é a lista do projeto ou do arquivo do usuário com o que altera respostas ou saída de ferramentas; sem lista, o padrão é context-mode, caveman, ponytail e as skills do mattpocock. `skill-evals.mjs` e o `run-local.mjs` do plugin passam a lista nos dois braços por `--settings` (nada é gravado no worktree), `--plugins-on <id>` mantém um numa rodada, e `evals.coreRules: false` ou `--core-rules off` tira as regras base do SessionStart (`ZF_CORE_RULES=off`) para medir uma skill sozinha. As regras base ficam ligadas por padrão: fazem parte do produto e são iguais nos dois braços, então mudam o número absoluto, não a comparação.

## Notas da implementação (v0.18.1)

- `config.mjs set worktree.dir <pasta> --user` grava a pasta dos worktrees no arquivo do usuário; as outras chaves de `worktree` continuam só do projeto.

## Notas da implementação (v0.19.0)

Do teste no Aura com a 0.18.1 (23/12): `wt.mjs create` em `C:\Dev\worktrees\mk-particles-lib`, o card abrindo direto na pasta, plugin e CodeGraph ok. O que saiu errado, corrigido de forma genérica:

- **Base que sumia em silêncio.** A base do `worktree-base.mjs set` vale 24 h; vencida, o worktree saía do remoto sem dizer. Agora o `create` diz que a base venceu (no stderr e no `.zf-slot`, que a sessão repassa), `worktree-base.mjs show` também, `set --hours <n>` faz durar mais e `wt.mjs create <nome> --base <ref>` dá a partida direto (branch local, `origin/<ref>` ou commit).
- **Daemon do CodeGraph segurando a pasta.** `codegraph serve --mcp` aberto por uma sessão deixa o índice aberto, e no Windows o git não apaga a pasta. A remoção lê `.codegraph/daemon.pid`, confere pelo registro do codegraph (`~/.codegraph/daemons`) ou pelo processo que é dele, manda SIGTERM, espera até 5 s e só então remove; tenta de novo depois de 1 s e, se falhar, diz a mensagem do git e que um programa com arquivo aberto segura a pasta.
- **Registros de plugin órfãos.** A remoção tira do `installed_plugins.json` os registros de escopo projeto ou local daquela pasta (gravação atômica sobre uma leitura nova); as cópias dos plugins ficam.
- **Versão diferente no worktree.** `claude plugin install` buscava a versão mais nova (context-mode 2.2.24 contra 1.0.169 na pasta principal). Agora o registro da pasta principal é copiado com a pasta do worktree, apontando para a mesma cópia em disco: mesma versão, sem download. Só quando essa cópia não existe mais roda o `claude plugin install`. Não verificado aqui que o Claude Code aceita o registro copiado (a nuvem não carrega plugins de escopo projeto): conferir no Aura com `claude plugin list` no worktree.
- **Sem node_modules.** `worktree.install` já existia; agora aceita `auto`, o install congelado do lockfile (`pnpm install --frozen-lockfile`, `npm ci`, `yarn --immutable` ou `--frozen-lockfile`, `bun --frozen-lockfile`). O setup pergunta.

## Notas da implementação (v0.19.1)

Do `wt.mjs move` do DEV-1006 no Aura com a 0.19.0 (23/12): pasta nova, branch, 3.455 arquivos em stage, vaga, CodeGraph e plugins na versão da pasta principal (registro copiado) ok. Duas sobras, corrigidas:

- **Registros da pasta antiga.** O `move` copiava os registros para a pasta nova e deixava os da antiga no `installed_plugins.json`. Agora os tira, como a remoção.
- **Branch de teste mantido sem motivo.** A remoção usava `git branch -d`, que compara com o HEAD da pasta principal (master); um worktree criado com `--base DEV-1006` e sem commits próprios ficava com o branch. Agora o branch sai quando todo commit dele está em outro branch ou num remoto, e fica só quando tem commits que nenhum outro tem, com o `git branch -D` na mensagem.

## Notas da implementação (v0.19.2)

Mais dois achados do Aura depois da mudança do DEV-1006:

- **Confiança da pasta.** O app desktop recusou sessão remota no DEV-1006 movido ("Workspace ... is not trusted"). O Claude Code guarda a confiança por caminho em `~/.claude.json` (`projects["<pasta>"].hasTrustDialogAccepted`, ou em `$CLAUDE_CONFIG_DIR/.claude.json`), e o `move` não levava a entrada. Agora leva a entrada inteira da pasta antiga para a nova, escrita no mesmo formato de chave (barras normais no Windows), só quando a antiga tinha `true`. Nunca cria confiança: pasta antiga sem confiança dá aviso para abrir a nova uma vez no Claude Code. Gravação por arquivo temporário sobre leitura nova; uma sessão do Claude Code gravando o mesmo arquivo no mesmo instante pode desfazer, e aí basta abrir a pasta uma vez.
- **context.db do context-mode.** Os worktrees de teste, criados com a 0.18.1 (que rodava `claude plugin install`), receberam a 2.2.24, que migrou o banco compartilhado para o schema 9; a 2.1.7 da pasta principal passou a recusar ("schema is version 9, expected 6"). A 0.19.0 já copia o registro da principal. O caminho que ainda instalava versão nova era a cópia da principal sumida do disco: agora nada é instalado e o aviso pede para reinstalar na principal antes. O banco não volta de versão; a saída é atualizar o context-mode da principal (e de cada worktree com a versão antiga), como o `ctx_doctor` do próprio context-mode indica. Não verificado: com auto-update ligado no marketplace do context-mode, o Claude Code pode atualizar um registro antes de outro e separar versões; isso fica fora do plugin.

## Notas da implementação (v0.20.0)

Fases 2 e 3 da proposta entre IAs: o mesmo plugin em Claude Code, Codex e Gemini CLI. Testado de verdade com o Codex 0.180 e o Gemini CLI 0.74.1 contra servidores de modelo locais (`dev/agents/real-run.mjs`), sem conta nem rede.

- **Codex** instala o plugin pelo mesmo marketplace (`.claude-plugin/marketplace.json`) e roda o `hooks/hooks.json` como está: mesmos nomes de evento, `${CLAUDE_PLUGIN_ROOT}` definido (e `PLUGIN_ROOT`), `WorktreeCreate`/`WorktreeRemove` ignorados sem erro. A diferença é a edição: chega como `tool_name: "apply_patch"` com o patch inteiro em `tool_input.command`. Os hooks agora leem os arquivos do patch (`*** Add/Update/Delete File:`, `*** Move to:`) e checam cada um. Ganhou `.codex-plugin/plugin.json` (com a mesma versão; um teste confere as três). Os hooks pedem confiança uma vez (`/hooks`).
- **Gemini CLI** lê os hooks de uma extensão em `hooks/hooks.json`, o mesmo caminho do Claude Code, em outro formato; com os dois no mesmo arquivo, o Gemini avisa "Invalid hook event name" e o `SessionStart` rodaria sem `${CLAUDE_PLUGIN_ROOT}`. Por isso a extensão é montada numa pasta própria (`gemini-extension.mjs build --link`, em `~/.zero-friction/gemini/zero-friction`): manifesto, os 4 hooks nos eventos do Gemini (`SessionStart`, `BeforeTool`, `AfterTool`, `AfterAgent`), `run-hook.mjs` que acha o plugin a cada execução (pasta da última montagem, `ZF_PLUGIN_ROOT`, registro do Claude Code ou cópia do Codex; sem plugin, não faz nada) e cópia das skills, refeita no início da sessão quando a versão do plugin muda. A tabela de nomes é a do próprio `gemini hooks migrate --from-claude`.
- **`${CLAUDE_PLUGIN_ROOT}` nas skills:** o Claude Code troca pelo caminho; Codex e Gemini mostram o texto como está e o shell não tem a variável. O início de sessão, nesses dois, diz ao modelo qual é a pasta do plugin. O bloco do `AGENTS.md` também diz para usar `node .zero-friction/bin/zf.mjs <pasta>/<script>.mjs`, e o `zf.mjs` agora acha a cópia do Codex numa máquina sem Claude Code.
- **Projeto:** `other-agents.mjs setup --agents codex,gemini` espelha `.claude/skills` em `.agents/skills` (lido pelos dois; um projeto que já escreve skills em `.agents/skills` mantém essa pasta como fonte), coloca `AGENTS.md` no `context.fileName` do `.gemini/settings.json` ao lado do `GEMINI.md`, e o `install-stack-skills.mjs` atualiza o espelho na hora. O setup pergunta no briefing se a pessoa ou o time usa Codex ou Gemini.
- Ficam só no Claude Code: a criação automática de worktree pelo hook, a instalação do plugin por pasta e os subagentes. `rtk-rewrite` e `cloud-addons` não entram na extensão do Gemini.

## Notas da implementação (v0.20.1)

Do Aura, ao atualizar para a 0.20.0 (23/12): `claude plugin update` rodado dentro do worktree DEV-1006 respondeu "already at the latest version" e deixou o registro do worktree na versão antiga (zero-friction em 0.19.1, context-mode em 2.1.7); o CLI compara com a instalação mais nova em qualquer pasta. Só desinstalar com `--keep-data` e instalar de novo resolveu, e no escopo `project` isso reescreveu o `.claude/settings.json` rastreado do worktree. Também sobravam registros de worktrees já movidos ou removidos e um duplicado da pasta principal em minúsculas (`C:\dev\...`).

- O worktree segue a pasta principal: o início de sessão (e `wt.mjs plugins`) copia para cada worktree o registro da principal de cada plugin com escopo `project` ou `local` (mesma versão, mesma cópia em disco), sem CLI e sem tocar em settings. Atualizar passa a ser só na principal; os worktrees pegam no próximo início de sessão, e uma sessão já aberta carrega ao reiniciar. Vale para todos os plugins por pasta (context-mode incluído), nunca com versão mais nova que a da principal.
- Registros de pastas que não existem mais dentro das pastas de worktree são removidos; fora delas, nunca (pode ser um disco desmontado). No Windows e no macOS, um registro em outra grafia de maiúsculas é removido quando existe o gêmeo com a grafia do disco, e a cópia da principal prefere o registro com a grafia exata.
- O escopo: o plugin pode estar em `local` (Aura) ou `project`. Os companheiros (context-mode) são instalados no mesmo escopo do zero-friction, e as instruções de atualização deixam de fixar `--scope project`.
- Para testar outra versão de um plugin em um só worktree: `claude --plugin-dir`, ou `worktree.plugins: false`.

## Notas da revisão de 23/12/2026

Pesquisa nas documentações em 23/12/2026, para o plugin não seguir o que já mudou.

- **SessionStart em `fork`.** A base entra também quando a sessão nasce de `--fork-session`, `/branch`, `/fork` ou de uma conversa mandada para segundo plano (matcher `startup|resume|clear|compact|fork`; [hooks](https://code.claude.com/docs/en/hooks.md)).
- **Relatório por `SubagentHandback`.** Ver "SubagentStop e Stop" acima: PreToolUse com matcher `SubagentHandback` no `report-format`; o SubagentStop passa quando houve uma entrega por essa ferramenta (marca deixada pelo PreToolUse ou a chamada no transcript do agente).
- **RTK no Codex.** O Codex só aceita `updatedInput` com `permissionDecision: "allow"` e marca o hook como falho sem isso ([hooks do Codex](https://learn.chatgpt.com/docs/hooks)). Esse `allow` pode pular a aprovação do próprio Codex, então no Codex o `rtk-rewrite` não reescreve nada; no Claude Code continua sem decisão, para as regras de permissão e o modo auto decidirem.
- **MCP 2026-07-28.** A especificação ficou sem estado: sem `initialize`, com `server/discover` obrigatório e a versão no `_meta` de cada pedido ([changelog](https://modelcontextprotocol.io/specification/latest/changelog)). O cliente do `mcp-eval.mjs` sonda com `server/discover` e cai para o `initialize` num servidor antigo.
- **Gemini CLI e Antigravity.** Desde 18/06/2026 o Gemini CLI não atende mais assinantes Google AI Pro e Ultra nem o Code Assist gratuito; só funciona com chave paga da API Gemini ([aviso do Google](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), 19/05/2026). O sucessor, Antigravity CLI (`agy`), tem plugins (`agy plugin import gemini`), hooks (PreToolUse, PostToolUse, SessionStart, Stop) e lê `.agents/skills` e `AGENTS.md` por padrão ([migração](https://antigravity.google/docs/cli/gcli-migration/)). Suporte ao Antigravity ainda não feito.
- **Marketplace na nuvem.** Nas sessões na nuvem da Anthropic os marketplaces declarados no repositório não são adicionados; é preciso adicionar o marketplace em claude.ai/customize/plugins, senão nenhum hook do plugin roda lá. Atualização em segundo plano de repositório privado precisa de credencial git sem prompt (`gh auth login` e `gh auth setup-git`, ou chave SSH no ssh-agent); `CLAUDE_CODE_PLUGIN_KEEP_MARKETPLACE_ON_FAILURE=1` mantém o último checkout quando a checagem falha ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace)).
- **`claude plugin eval`.** O alvo é a pasta do plugin: `claude plugin eval . --eval-dir dev/evals/cases` (Claude Code v2.1.269+). `plugins` recebe pastas relativas ao caso, não nomes; `add_dirs` fica em `context:` e só aceita pastas dentro do caso; `max_turns` padrão 10; conceder Bash exige o sandbox do sistema (bubblewrap e socat no Linux, WSL2 no Windows) ([docs](https://code.claude.com/docs/en/plugin-evals.md)).

## Notas da implementação (entregas a partir do DEV-1006, 24/12/2026)

De uma execução real no particles (Bitbucket, padrão `master`, um commit por branch com amend), com worktrees de entrega criados a partir do DEV-1006. Quatro falhas, corrigidas de forma genérica:

- **Commit único contado da base errada.** `commit.mjs`, o `workBase` dos gates e o `push.mjs` contavam os commits próprios desde `gitHost.baseBranch`; num worktree saído do DEV-1006, o commit do DEV-1006 parecia ser da entrega e o `commit.mjs` o emendava. Agora o branch criado pelo plugin (`wt.mjs create`, WorktreeCreate, `assemble-delivery`) grava de onde partiu no config do git: `branch.<nome>.zfBase` (a ref) e `branch.<nome>.zfBaseCommit` (o commit). É por branch, não por pasta, então sobrevive ao `wt.mjs move`; `git branch -m` leva junto e `-D` apaga; ler custa uma chamada ao git. `scripts/lib/branch-start.mjs` resolve: merge-base com a ref quando ela existe; se a base foi reescrita depois (DEV-1006 emendado, o commit antigo só existe no branch) ou sumiu, o commit gravado, enquanto o branch o contém; sem nada disso, o comportamento antigo. Commit, push, gates, reuse scan, changed-lines e o gate de saída usam essa base. `worktree-base.mjs record <ref>` grava à mão para branches antigos.
- **Integrar na base certa.** `integrate.mjs` e `assemble-delivery.mjs` partem do início gravado do branch de entrega, depois da base local (`worktree-base.mjs set`, ou o branch do worktree onde roda), depois de `gitHost.baseBranch`; `--base` vence. `worktree-base.mjs of <branch>` imprime essa base (é o `baseBranch` do run-delivery). O integrate leva só o trabalho próprio da entrega (desde o início gravado, como um commit aplicado por cherry-pick de três vias), então uma base emendada no meio do caminho não recebe o commit antigo de novo. Com `commits.landing: "single"` e uma base que é branch próprio com seu commit, a entrega entra nesse commit (amend, mensagem mantida sem `--message`); senão vira um commit novo. A base muda onde está checada (o worktree do DEV-1006), sem trocar o branch de outra pasta.
- **Confiança da pasta no create.** O `move` já levava `hasTrustDialogAccepted` do `~/.claude.json`; o `create` não, e a primeira sessão num worktree fora do repositório pedia confiança ou travava. Agora o `create` (e o WorktreeCreate) copia a confiança da pasta de onde foi criado, ou da principal, pela mesma função do `move` (`claude-trust.mjs`); só a confiança, nunca criada do nada.
- **Pasta sem config.** Criar o worktree a partir do `master` (plugin nunca configurado) enquanto a base DEV-1006 tem `.zero-friction/config.json` pulava o install e as portas em silêncio. Agora o config vem do branch de início (`git show <ref>:.zero-friction/config.json`, com a camada do usuário), ou do arquivo do próprio worktree novo; sem nenhum dos dois, o stderr diz que install e portas foram pulados e por quê.

## Notas da implementação (migração de builder no particles, 24/12/2026)

Duas entregas paralelas a partir do DEV-1006 ("Migrar o build da lib hadrons/elements para o builder novo de biblioteca do Angular") mostraram sete falhas do fluxo, corrigidas de forma genérica na 0.23.0:

- **Cópia velha das skills de stack.** As skills do particles vinham de um pack anterior à 0.21.0: diziam "Nx 24.1" e "não confirmado se os executores do Nx adotam o builder novo", com o Nx 24.2.1 instalado. As duas usaram `@angular/build:library` direto. Agora o SessionStart e o `config.mjs for` (`outdatedSkills`) apontam a cópia desatualizada e a do plugin, e mandam confiar nos pacotes instalados.
- **Migração sem olhar o instalado.** `handling-requests` passo 1.7: numa troca de ferramenta, ler versões do manifesto e do lockfile e o que o plugin do orquestrador oferece (`node_modules/@nx/<plugin>/executors.json`, `generators.json`, `migrations.json`) antes de editar à mão; a migração oficial antes de reescrever. O pack `working-in-nx` ganhou a regra do executor que envolve a ferramenta.
- **Tamanho errado.** As duas trataram como pequena. Agora nunca é pequena: mudança no que uma lib publicada entrega (manifesto, entradas, layout), troca de ferramenta, ou edição de arquivo do workspace (`nx.json`, tsconfig ou package.json da raiz, CI). A linha do caminho vem antes do primeiro build, install ou edição.
- **Diferenças do pacote decididas sozinhas.** `tslib` saiu de `dependencies`, `main` e `types` entraram, sem pergunta nem changelog. Agora comparar o pacote antes e depois e perguntar cada diferença do manifesto. `asking-questions` lista o que uma migração deixa aberto (escopo, caminho, o que o consumidor recebe, arquivos compartilhados).
- **Trava de saída levando a editar outro projeto.** A typecheck afetada falhou no `tools/figma-tokens-export` (saída de build que só existia no checkout principal) e as duas removeram a referência do tsconfig dele. A mensagem do gate agora lista os projetos que a mudança toca e diz para não editar outro projeto só para passar: descobrir se a mudança causou, e se não, relatar e perguntar.
- **Edições por script.** As sessões editaram com `node -` e `sed -i`, e o hook de format e lint não viu. Regra base 6, `implementing` e o implementer: editar com Edit e Write.
- **Entregas irmãs.** Nenhuma sabia da outra; as duas editaram `nx.json`, o tsconfig do figma e a mesma linha da skill `working-in-nx`, cada uma dizendo que a outra lib ainda usava ng-packagr. `status.mjs` e o SessionStart listam os outros checkouts na mesma base com os arquivos alterados (staged também) e o que coincide (`lib/sibling-work.mjs`); arquivo compartilhado tem um dono, e quem integra depois faz rebase.
- **Decisões sem registro.** A troca do ng-packagr, o oxlint primeiro com ESLint para templates e regras com tipo, e o mínimo de Nx não estavam em ADR. `recording-decisions` ganhou "Quem registra e quando": a primeira entrega de uma série escreve o ADR, as outras ligam; decisão já em uso sem registro vira sugestão de ADR; versão só no `package.json`, uso na seção "This project" da skill.

## Falha conhecida e aceita (24/12/2026, 0.24.0)

Na sessão do elements a typecheck afetada falhava no `figma-tokens-export` (saída de build que só existe no checkout principal), o Vitor decidiu corrigir à parte e a trava de saída barrava o turno de novo a cada vez. `scripts/checks/known-failures.mjs add --reason ... --by ...` registra a decisão: as linhas de erro da última falha da trava neste checkout (ou de `--check`), normalizadas (sem ANSI, sem caminho do checkout, sem números e tempos), com motivo, quem decidiu, data e fim (14 dias, no máximo 30). Fica no diretório comum do git (`<git-common-dir>/zero-friction/known-failures.json`): vale para todos os worktrees da máquina e nunca entra em commit. A trava deixa passar uma checagem que falha só quando toda linha de erro dela está num registro vivo da mesma checagem; avisa uma vez por sessão para o relatório dizer que continua falhando; qualquer outra linha, em qualquer projeto, bloqueia; saída sem linha de erro reconhecível bloqueia; registro vencido bloqueia e pede renovar ou corrigir. Só se registra depois da resposta da pessoa, nunca por conta do agente; o implementer não registra, devolve como decisão pendente. O `delivering` cita no PR a checagem aceita.

## Registros na revisão pré-entrega (24/12/2026, 0.25.0)

Pedido do Vitor: a revisão antes da entrega deve checar se specs e ADRs foram criados ou atualizados, no formato do plugin e no formato de specs que o projeto já usa, como já se espera de skills de uso, CHANGES e RELEASE-SUMMARY. `scripts/delivery/records.mjs` lista, para os arquivos da mudança, o que ela deve além do código, por projeto: History da spec do assunto (`targets` da spec, ou pasta com o nome do projeto), specs nos formatos que o projeto mantém (OpenSpec, Spec Kit, mattpocock, pastas próprias, pelo `detect-docs.mjs`: os arquivos que citam o projeto), changelog pela fonte (linhas do commit, arquivo de mudança ou buffer), o buffer de migração (`CHANGES.md` ou seção Unreleased) quando muda entrada, manifesto ou build de uma lib, skills de uso da lib, o RELEASE-SUMMARY (só no release), ADR quando a mudança troca executor, builder ou dependência ou edita arquivo do workspace (procurado em `paths.decisions` por esses nomes, ou adicionado), e skills de stack que citam um arquivo alterado. Cada item sai `missing`, `check`, `present` ou `later`. O reviewer trata `missing` como blocker, salvo quando o plano ou o relatório diz por que não precisa; o `delivering` e o caminho pequeno rodam antes do PR.

## Plano no checkout onde a sessão trabalha (24/12/2026, 0.26.0)

Numa sessão aberta no worktree do DEV-1006 (`worktree.dir` = `C:/Dev/worktrees/{repo}`, fora do repositório), o `planning-deliveries` rodou `init-delivery.mjs ai-providers` e o plano foi criado no checkout principal, que estava no `master`; ler `.zero-friction/deliveries/ai-providers/plan.md` no worktree falhou. A causa era a decisão da 0.7.0: `deliveriesDir` resolvia sempre para o checkout principal (`mainCheckoutRoot`), pensando em worktrees de bloco temporários. Com a sessão inteira num worktree de issue, isso põe o plano no branch errado, e com `deliveriesInGit` ele nem pode entrar no commit do branch da entrega.

Decisão: o plano mora no checkout onde a sessão trabalha (`checkoutRoot`, a pasta com o `.git` do worktree). Alternativas descartadas: manter no principal e só ajustar a leitura (o plano continuaria fora do branch, e `deliveriesInGit` não funcionaria); gravar no worktree de bloco o checkout de origem (precisaria distinguir worktree de sessão de worktree de bloco no WorktreeCreate, que não informa isso).

- `deliveriesDir(root)` é a pasta do checkout atual; `deliveryDir(root, id)` procura o plano por id neste checkout, depois no principal, depois nos outros worktrees (`git worktree list`), e cai neste quando nenhum tem. Assim o implementer no worktree do bloco acha o plano do checkout que começou a execução, e um plano deixado no principal antes da 0.26.0 continua achado.
- `init-delivery` cria sempre no checkout atual e recusa um id que já existe em outro checkout, dizendo onde. `close-plan` apaga e faz `git rm` no checkout que tem o plano, e o item de backlog é lido e apagado ali; `backlog.mjs` lê e grava os itens no checkout atual (são arquivos do branch). `merge-block-states`, `issue-updates`, `attach` e a evidência (`paths.evidence` também) seguem o checkout do plano.
- `pullBlocksFromWorktrees` copia os arquivos de bloco de todos os checkouts para o que tem o plano. Remover um worktree (`wt.mjs remove`, varredura do SessionStart) recusa quando ele tem um `plan.md` que o git não rastreia, porque o plano iria junto.
- O write-guard aceita escrita na pasta de entregas de qualquer checkout do mesmo repositório (o canal de estado), e nada mais fora do worktree.
- Com `deliveriesInGit`, o `push.mjs` deixa o plano ir com o branch (antes recusava, e o plano nunca chegava à outra máquina, que é o motivo da opção); só o PR espera o plano sair (`close-plan.mjs --check`, passo 2 do `delivering`). Com a opção desligada, o push continua recusando plano no git.
- `status.mjs` lista as entregas deste checkout e as dos outros, com `where` e `dir` (pasta absoluta); o `run-delivery` recebe `deliveryDir` e passa ao implementer. O SessionStart, num worktree, cita uma vez os planos que ficaram no checkout principal, para a sessão mover em vez de recriar (perguntando antes).

## Falhas de duas sessões no particles (24/12/2026, 0.27.0)

Revisão das sessões ai-providers (DEV-1006, entrega pedida "no branch atual, em stage, sem commit") e Nx Cloud (DEV-1006-nx-cloud) no 0.25.0. Correções genéricas:

- **Fluxo pulado por uma skill de tipo de trabalho.** O `tuning-pipelines` carregou e a sessão foi direto ao código, sem linha de tamanho, plano, revisor nem `records.mjs`. Agora ele abre dizendo que roda dentro do caminho do `handling-requests` (mudança de pipeline ou de arquivo do workspace nunca é pequena), e o `handling-requests` diz o mesmo para toda skill de tipo de trabalho. A trava de saída roda `records.mjs` depois das checagens, só na sessão principal, e para uma vez por registro faltando.
- **Trava de saída medindo o branch inteiro.** Num branch sem início gravado (DEV-1006 feito à mão), a base caía no merge-base com o master e pegava 22 projetos. O SessionStart grava o HEAD do início da sessão (`lib/session-work.mjs`, por `session_id`), e a trava conta dali quando está no branch e depois do início do branch. O PostToolUse grava os arquivos que cada agente escreveu: o subagente responde só pelos seus, e a sessão deixa de fora os de agentes ainda rodando (por até 30 minutos sem escrita). O aviso de código repetido conta por par de arquivos, então um achado novo não traz de volta os já mostrados.
- **Entrega em stage sem o fluxo.** Três agentes genéricos com prompts à mão no mesmo checkout, sem implementer, checagens finais nem revisão. O `run-delivery` ganhou `mode: "staged"`: blocos isolados, checagens e revisão como sempre, e no fim `git diff base...delivery/<id> | git apply --index --3way` no checkout da sessão, sem commit nem PR. O `handling-requests` proíbe trocar os implementers por agentes com prompt à mão e pede `records.mjs` e revisão antes de dizer "pronto para teste".
- **Decisões atribuídas à pessoa.** Escolhas de custo, acesso ou segurança (token de leitura e escrita, branches no serviço pago, workers, timeout, modo de cache) viram pergunta numerada mesmo dentro de um passo aprovado (regra base, `tuning-pipelines`); o ADR só diz que a pessoa decidiu o que ela escolheu, o resto fica "proposto, a confirmar" (`recording-decisions`). `nx-cloud.md` ganhou a seção de tokens e acesso.
- **Quebra possível sem pergunta.** Uma rota nova sob um prefixo que o app configura podia esconder uma rota que o app já servia, e saiu como "vale saber". Regra base 4 e a lente de API do revisor: quebra suspeita é pergunta.
- **Irmãos.** O checkout do próprio DEV-1006 aparecia com 3740 arquivos (tudo desde o master). Agora a base conta só o que mudou depois que este checkout partiu dela. O `handling-requests` manda reconferir os irmãos antes dos blocos e antes do relatório, e diz como trazer o stage de outro checkout (`git diff --cached` lá, `git apply --3way` aqui, depois do sim).
- **Permissões do projeto.** `Bash(node scripts/release/*)` barrou a validação do changelog. `scripts/setup/permission-conflicts.mjs` cruza `deny` e `ask` das configurações com os comandos que o fluxo roda; setup e `checking-health` usam.
- **Edição por shell.** `sed -i`, `node -e` com `writeFileSync`, python. O write-guard recusa uma vez por tipo e sessão (a segunda tentativa passa, para o caso raro em que as ferramentas de edição não servem); a regra base cita o Windows (node, python costuma faltar).
- **`nx-cloud.md`.** Atomizer sem Workers sai com erro no Nx 24.2.1 sem `NX_SKIP_ATOMIZER_VALIDATION=true` (lido no código pela sessão); créditos esgotados (Hobby desliga, 401 sai com erro, `start-workers` sai com erro) e caminho padrão sem nuvem; Bitbucket (só o passo com `start-workers` distribui, `NX_CI_EXECUTION_ENV`, `.gitignore` de `.nx` esconde o `ci.yaml`); o link novo do ci-config; o glob dos alvos divididos segue `ciTargetName`. Termos do Hobby: conferir na página de preços.
- **Medir ou não.** `tuning-pipelines` diz o que fazer sem execuções para ler ou quando a pessoa pede para não medir (estimar pelo arquivo, marcar como estimativa, comparar depois de 5 execuções no ADR) e quando pede tudo junto. `bitbucket.mjs baseline` dá mediana e p90 por passo.
- **Linha de History escrita cedo.** `close-plan.mjs` marca `present` a linha que a spec já tem para a entrega (pela chave da issue, ou pelo motivo), e o `delivering` não a repete.
- **Fatos do Nx.** `nx show project` trava minutos com `@nx/gradle`; `NX_GRADLE_DISABLE=true NX_DAEMON=false` responde na hora. `nx_docs` do MCP falhou com 500: ler a página com `.md`. "This project" do pack liga os ADRs.
- **Contexto e linha de tamanho.** O mapeamento de um pedido grande vai para o `researcher`; a linha de tamanho é a primeira linha da primeira mensagem.
- **Arquivo novo sem pasta própria** (pedido do Vitor). Componentes e arquivos novos no chat e no gravitons foram criados soltos, no mesmo nível das pastas dos irmãos. A regra base, o `implementing` e o implementer pedem seguir o layout dos irmãos (pasta própria por unidade, aninhada por contexto), e a lente de regras do revisor trata arquivo solto como blocker.

## Falhas da sessão de integração dos modelos (25/12/2026, 0.28.0)

Revisão da sessão "Claude e GPT model integration" no particles (0.27.0 ativa desde o meio dela). Doze falhas que a 0.27.0 ainda deixava passar, corrigidas de forma genérica:

1. **Passo exigido por um registro de decisão.** O ADR 0038 pedia avaliação com o modelo antes de mudar texto que o modelo lê; a sessão leu, mudou o guia, fez commit e push, e só depois perguntou. Config `gates` (`name`, `paths`, `step`, `decision`), `config.mjs for` lista os de cada arquivo, `scripts/checks/gates.mjs list|check|done --by` registra o passo por branch no diretório comum do git, a trava de saída avisa uma vez e o `push.mjs` recusa enquanto um gate alcançado não está feito. O `handling-requests` lê a seção Related das specs tocadas e os registros ligados; o setup oferece os gates a partir dos ADRs.
2. **Pedido de layout lido errado.** "Mesmo nível do anexo" virou mover os botões errados. O `handling-requests` ganhou "Um pedido novo no meio do trabalho": linha de tamanho, item no plano, uma frase dizendo o que move e o que fica, e foto antes e depois (`shoot.mjs`).
3. **Visibilidade no Java.** A divisão em `ai/relay` e `ai/catalog` tornou públicas classes e métodos de uma lib publicada. Regra base: no Java pasta é pacote, a divisão não pode aumentar a visibilidade, e se só `public` resolve, perguntar. `records.mjs` marca `visibility` (missing) quando a mudança adiciona tipos ou métodos públicos em Java numa lib publicada; o revisor trata como blocker sem o OK.
4. **Lint restrito fora da lista.** A sessão escolheu à mão as checagens antes do push e deixou de fora o lint restrito, e disse "já está no master" sem rodar lá. `scripts/checks/full-check.mjs` roda todo `commands.fullCheck` e grava a passagem para a árvore do HEAD; o `push.mjs` pede essa marca quando o arquivo do projeto lista `fullCheck` (`fullCheckBeforePush`, `--skip-full-check` para um push de trabalho em andamento pedido pela pessoa). `scripts/checks/on-base.mjs` roda um comando na base num worktree temporário e diz se a falha é do branch.
5. **Mensagem de commit atrasada.** Sete minutos parados com testes verdes esperando o agente de mensagem. `writing-commit-messages`: começar junto das checagens finais; na emenda de uma linha, a sessão escreve e roda `check`.
6. **Base da sessão perdida na emenda.** Com um commit por branch, o amend tirava o início da sessão do branch e a trava voltava ao merge-base. `sessionBase` aceita o início quando o pai dele está no branch.
7. **Script que grava arquivos.** `node arquivo.mjs` escapava do write-guard. Escrever um script (`.mjs`, `.js`, `.ts`, `.py`) que grava arquivos fora do projeto, ou com nome de rascunho, é recusado uma vez por sessão.
8. **Teste rodado dentro da lib** criou `libs/gluons/dist` e quebrou o build. Regra base: rodar pela raiz, pelo runner do workspace.
9. **Portas.** Servidores deixados para a pessoa ocupavam as portas do teste de ponta a ponta, e reiniciar a API apagou as chaves digitadas. `ports.mjs` dá `testPorts` (porta + `worktree.testPortOffset`, padrão 1000); `checking-ui`: nunca parar nem reiniciar o servidor da pessoa, e rodar o e2e no estado final.
10. **Pedidos novos sem caminho** (layout, pastas, máscaras): ver item 2.
11. **Nota que não bloqueia de novo** fez a sessão reenviar o relatório e repetir a pergunta três vezes. A regra base e as notas da trava pedem uma linha, sem reenviar o relatório.
12. **Pastas.** A regra "seguir os irmãos" deixava um arquivo novo solto quando os vizinhos estavam soltos. Agora toda unidade nova ganha pasta própria, aninhada por contexto, mesmo ao lado de arquivos soltos (regra base, `implementing`, implementer, revisor).

A regra base está a poucos caracteres do limite de 10 mil do SessionStart com 15 entregas listadas; a próxima adição precisa tirar texto de outro lugar.

## Resumo de release junto com o CHANGES (25/12/2026, 0.29.0)

Pergunta do Vitor no DEV-1006: o RELEASE-SUMMARY.md não acompanhou o CHANGES.md, e seis mudanças ficaram de fora (uma quebra no NavService, AM/PM no time-picker, leitor de tela no datetime, barra de rolagem, erro com "Tentar de novo" no ai-chat, texto literal no dumb-chat). O `writing-changelogs` dizia para escrever o resumo só no release.

Agora o resumo é o da próxima versão e acompanha o buffer entrada por entrada: cada entrada nova do `CHANGES.md` que o consumidor vê ganha sua linha no resumo, nomeando a coisa de que trata, ou é marcada `<!-- internal -->`. `records.mjs` compara as entradas que a mudança adiciona com o resumo ao lado (cobre quando o resumo cita um nome de código da entrada, como `NavService` ou `time-picker`, ou duas palavras longas dela) e marca `missing` as que faltam; a trava de saída avisa uma vez, o revisor trata como blocker e o `push.mjs` recusa até cobrir ou marcar. A comparação por palavras é aproximada: um resumo que fala da mudança com outras palavras pode precisar citar o nome do componente.


## "Pronto" dito por script (25/12/2026, 0.30.0)

Revisão independente de uma entrega visual feita com a 0.29.0. Para cada falha: lacuna do plugin ou regra que existia e não foi seguida.

1. **Prints "escuros" claros** (lacuna). `shoot.mjs` só emulava `prefers-color-scheme`, e o projeto troca o tema com uma classe no `body`. `evidence.themeSwitch` diz como trocar (`media`, `class`, `attribute` ou `query`, este para um global do Storybook); o script sai com 4 quando claro e escuro dão a mesma imagem.
2. **Sem par antes e depois, composição, nota e vídeo** (lacuna). `evidence/check.mjs` confere o que a configuração pede: antes e depois de cada story em cada largura e tema, a imagem lado a lado, a nota e o vídeo quando há roteiro.
3. **Plano desatualizado ao "terminar"** (lacuna: `close-plan.mjs` só conferia no fechamento). `delivery/ready.mjs` lista itens abertos, decisões pendentes, blocos não concluídos, revisão, registros, arquivos e evidências; a trava de saída avisa uma vez por entrega e sessão, e o `push.mjs` segura o branch (`--wip` para o push de trabalho em andamento que a pessoa pediu).
4. **Arquivos novos soltos e helpers sem teste** (regra existente, não seguida). `checks/new-units.mjs` confere pasta própria e teste com o nome do arquivo; a trava de saída avisa uma vez por arquivo e o revisor roda o script.
5. **Revisão final pulada** (regra existente, não seguida). A revisão fica registrada no plano (`Reviewed:`, via `ready.mjs reviewed`, chamado pelo run-delivery); sem ela o `ready.mjs` recusa.
6. **Print que não mostra o que o nome diz** (lacuna: a skill só mandava conferir o vídeo). `capturing-evidence` manda ler cada imagem; `check.mjs` acusa claro igual a escuro e antes igual a depois.
7. **Decisões da pessoa fora do plano, inclusive o OK de quebra** (regra existente para as respostas das perguntas; faltava a das decisões dadas durante o trabalho). `planning-deliveries` cobre as duas; `ready.mjs` recusa API pública mudada sem linha `Decided:` da quebra.
8. **`records.mjs` dizia "History updated" sem olhar a tabela; linhas iguais e sem id** (lacuna). A spec só conta quando a tabela History ganha linha; linha sem a chave do branch (ou do branch de origem) e linha repetida em várias specs viram `check`. `close-plan.mjs` usa `Issue:`, a chave do branch ou o id da entrega, e linhas `Change (<spec>):`/`Reason (<spec>):` por spec.
9. **Sugestões** (lacunas). `records.mjs` avisa componente mudado sem spec, entrada ou propriedade nova que a spec não cita, e RELEASE-SUMMARY de biblioteca quando a mudança é visível. `files.maxLines` guarda o limite de linhas que uma skill do projeto cita, sem lint que o cubra.

Nada foi para a regra base, que está perto do limite de 10 mil caracteres do SessionStart: tudo ficou em scripts e nas skills específicas.


## Worktree concluído sai do disco (26/12/2026, 0.31.0)

Vitor achou no Aura vários worktrees de tarefas já integradas no DEV-1006, dias depois. Causas, pelo código: (1) `integrate.mjs` removia o worktree com `git worktree remove --force` sem olhar o resultado; rodado de dentro do próprio worktree (como as sessões do Aura rodam), no Windows a remoção falha porque a pasta é a pasta atual de um programa aberto, e o branch também não sai, porque continua em uso; a mensagem só dizia "delete it by hand" para o branch. (2) A limpeza do início da sessão só removia worktree limpo do plugin parado há 6 horas, e deixava o branch quando os commits dele não estavam em outro lugar, o que é sempre o caso depois de um squash ou de um amend no commit único do DEV-1006. (3) Nenhum passo de entrega fora do `delivering` (integrar em outro branch, enviar para a pessoa) mandava remover, e nada impedia a sessão de dizer "concluído" com o worktree ainda lá. (4) O `--force` do `integrate.mjs` apagava o que não estivesse commitado.

Decisão (mudança de comportamento, registrada aqui porque o plugin guarda as decisões nesta spec):

- **Concluído por conteúdo.** `lib/worktrees.mjs` `worktreeWork` diz o que sobra de um worktree: `landed` (cada arquivo que os commits próprios do branch mudaram, renomeações contadas como apagar e criar, está igual na base: o branch de onde partiu, ou `gitHost.baseBranch` quando ele não existe mais, local ou no origin; nunca as duas, porque um commit que só desfaz algo da base ficaria igual ao `main` sem estar em branch nenhum; compara arquivos, não commits, porque squash, `integrate.mjs` e amend geram outros commits), `contained` (commits em outro branch local), `pushed` (no remoto), `empty` ou `open`. Só é seguro remover sem arquivo não commitado ou não rastreado, sem plano aberto que o git não rastreia e sem trava (worktree de agente ou sessão em segundo plano).
- **`wt.mjs finish [<nome>] [--all] [--dry-run]`** remove o worktree e apaga o branch local quando é seguro. Com nome (ou de dentro do worktree, sem nome), aceita também `pushed` e `empty`, porque nomear diz que acabou; `--all` só pega `landed` e `contained`, nunca um só enviado (o DEV-1006 publicado e em uso não sai). `--dry-run` diz o que sairia e por que cada outro fica.
- **O worktree em que a sessão roda é marcado**, não removido (`finished` no `.zf-slot`, com o branch e o commit da ponta), e um início de sessão em qualquer checkout do repositório, uma hora ou mais depois (a sessão que marcou pode continuar aberta nele, e o git só trava os de agentes e de sessões em segundo plano), o remove com o branch, depois de conferir de novo. Outro branch ou outro commit na ponta tiram a marca: o worktree foi retomado. A marca do `integrate.mjs` guarda também o commit que ele fez na base, e só vale enquanto esse commit está na base (um reset ou amend depois disso volta para as conferências normais).
- **`integrate.mjs`** recusa enquanto o worktree do branch tiver arquivo não commitado ou não rastreado, troca para a base no checkout principal quando ela não está em nenhum (antes trocava no checkout em que rodava, que podia ser o próprio worktree do branch), e depois de integrar remove o worktree pelo mesmo caminho seguro (ou marca, se roda dentro dele), dizendo o que aconteceu.
- **A limpeza do início da sessão** nunca remove o checkout em que a sessão abre, remove os marcados há uma hora ou mais e apaga o branch dos que já estão na base. Os que estão na base e continuam no disco (feitos à mão, adotados, recentes) são listados no contexto da sessão.
- **A trava de saída** nomeia uma vez por worktree e sessão os worktrees cujo trabalho já está na base e pede `wt.mjs finish`, também em turno sem mudança; só relê os worktrees quando um branch ou a lista de worktrees mudou.
- **Checklist:** `delivering` passo 9 e sua verificação, `branch-only` passo 5, `handling-requests` (trabalho que termina sem o `delivering`), `checking-health`. A regra base ficou como estava: ela está no limite de 10 mil caracteres do SessionStart, e a trava de saída e o início da sessão já cobram.

Limite conhecido: um branch cujo trabalho a base depois alterou de novo nos mesmos arquivos não conta como `landed` e fica até alguém nomeá-lo no `finish`; é o lado seguro do erro.

Uma revisão independente antes do merge achou quatro caminhos de perda (base trocada dentro do worktree que seria removido, marca sem reconferir, comparação com o `gitHost.baseBranch`, worktree marcado removido com a sessão aberta); os quatro foram corrigidos acima, com testes.


## Reaproveitar o que existe, espaçamento e "nada pendente" (26/12/2026, 0.32.0)

Revisão do Vitor no editor de formulário e no chat do particles, e a falha de fluxo do dia 25. Para cada ponto: lacuna do plugin ou regra que existia e não foi seguida.

1. **Chips e seletor de modelo feitos à mão ao lado do `mk-chip` e do options-list** (regra existente em prosa, sem checagem). `checks/reinvented.mjs` lê os componentes do próprio repositório (`selector` do Angular, `customElements.define`, `@customElement` do Lit), pelo prefixo que cinco ou mais compartilham ou por `designSystem.componentPrefixes`, e acusa classe adicionada com o nome de um deles (`model-chip`, `chips`) em arquivo cuja unidade não usa a tag. A trava de saída avisa uma vez por arquivo e componente, o revisor trata como blocker sem justificativa. A regra de onde o componente mora entrou em `composing-screens`, `implementing` e no revisor: no mesmo workspace, usar e perguntar se ele deve crescer; em outro repositório da organização, issue lá e registro de decisão aqui; pacote de fora, contorno nomeado como tal e issue. É heurística por nome: um seletor montado sem classe com o nome do componente passa. Para não inundar de falsos positivos, só lê marcação e estilos, a palavra tem que terminar a classe (`model-chip`, não `chip-row` nem `items-center`), palavras de layout (icon, text, item, header...) e o prefixo `app` ficam de fora, e a classe que nomeia um componente mais longo (`chip-list`) conta para ele.
2. **Opções do chat por `ng-content`** (lacuna). `composing-screens/references/component-apis.md`: composição é para regiões livres; itens que o componente desenha com as próprias partes (opções, ferramentas, modelos, chips) entram como dados, e o wrapper (ai-chat) repassa os mesmos dados tipados.
3. **Espaçamento desigual e header que muda de tamanho** (lacuna). `composing-screens` e `references/spacing-and-scroll.md`: um passo por nível de agrupamento, padding igual ao gap interno, alinhar antes de preencher, espaço reservado para o controle que aparece depois, uma região de rolagem por tela, cards com altura do conteúdo, nada rolando para o lado, respiro do fim da rolagem com `::after` ou margem e não padding. Ficou no plugin porque vale para qualquer tela; os valores do particles (16px) ficam no particles.
4. **"Nada pendente" sem a verificação completa** (regra existente: `push.mjs` pedia o full check, mas a sessão declarou o fim antes do push). A trava de saída avisa uma vez por branch e sessão (não a cada commit, e não quando há entrega aberta, que o `ready.mjs` já cobre) quando tudo o que é rastreado está commitado, há commits da sessão e `commands.fullCheck` não passou nessa árvore; `ready.mjs` lista o full check como `missing` numa árvore commitada (como `check` com mudanças não commitadas, nas entregas em modo staged).
5. **Skills de uso misturando composição, arquitetura e setup; stories repetidas** (lacuna). `authoring-skills` (skills de uso só com as peças do pacote; temas transversais em skills próprias, ligadas a elas) e `writing-stories` (uma story por componente alvo, outro comportamento vira passo ou teste da mesma story, story que não mostra nada novo sai; guia sem texto de uso próprio importa a spec ou a skill em vez de copiar).

A regra base ficou como estava, no limite de 10 mil caracteres do SessionStart.

Uma revisão independente antes do merge achou falsos positivos em massa (classes utilitárias, prefixo `app`, componentes compostos, encadeamento em TypeScript), o grep sumindo calado em repositório grande, lentidão por arquivo e o aviso do full check repetindo a cada commit e sumindo com um arquivo solto; todos corrigidos, com testes.


## Falhas relatadas pela sessão do particles (26/12/2026, 0.33.0)

A sessão do Aura que implementa a revisão do DEV-1006 listou seis falhas do plugin. Todas conferidas no código.

1. **Worktrees criados ao mesmo tempo derrubavam o agente** (lacuna). A gravação do registro de plugins do Claude Code lia e regravava o arquivo sem trava; com vários implementers começando juntos, um perdia o registro do outro e, no Windows, a troca do arquivo falhava com `EPERM` e o hook `WorktreeCreate` caía. Agora há uma trava ao lado do registro (pasta criada com `mkdir`, com o pid de quem a tem; tomada quando esse processo não existe mais ou ela passa de 10 s, e a espera é de 3 s, porque o início da sessão grava o registro várias vezes dentro do próprio limite de tempo), novas tentativas na troca do arquivo e nenhuma exceção: o que não der para gravar é avisado.
2. **Atualizar o plugin de dentro de um worktree só atualizava o checkout principal** (limite do CLI, já documentado). `wt.mjs plugins --update [<ids>]` roda `claude plugin update` a partir do checkout principal, de qualquer checkout, e depois alinha os worktrees.
3. **`wt.mjs remove --force` não removia worktree com stage, e sobravam pastas só com links** (mensagem enganosa e lacuna). O `--force` é só para worktree de outra ferramenta, e a mensagem agora diz isso, lista os arquivos e oferece `--discard`, que descarta as mudanças e diz quais. Quando o git deixa a pasta por não conseguir apagar links (junções do Windows), a pasta que só tem links e pastas vazias sai; uma com arquivo de verdade fica, nomeada. O link é removido, nunca seguido.
4. **Bloco dependente sem commit da base** (regra existente, não seguida: o implementer devia commitar). A trava de saída segura o `implementer` num worktree enquanto o bloco não está commitado, até três vezes, e o agente diz por quê.
5. **A trava de edição por script só barrava a primeira vez** (decisão de projeto que falhou: a segunda tentativa passava sem motivo, e as sessões tomaram isso como licença). Agora barra sempre, até o comando trazer o motivo (`ZF_EDIT_REASON="..." <comando>`) ou o script um comentário `zf-edit-reason: ...`. Também pega `node <arquivo>` e `python <arquivo>` rodando um script que grava arquivos de fora de todos os checkouts do repositório (a pasta temporária do sistema incluída) ou de uma pasta `tmp`, `temp` ou `scratch`; os scripts dos plugins, o código de outro worktree e nomes de arquivo como `clean-tmp.mjs` ficam de fora. O `node -e` e o `python -c` são lidos só no argumento entre aspas (ou no heredoc), para que uma palavra num comando seguinte ou numa mensagem de commit não conte.
6. **O plano não listou uma ADR e uma spec afetadas** (lacuna). O plano ganhou a linha `Decisions:` (`init-delivery.mjs --decisions`), `planning-deliveries` manda procurar nas pastas de specs e de decisões o que a mudança torna falso, e o `ready.mjs` recusa a entrega cuja mudança edita uma spec ou um registro de decisão que o plano não nomeia.

Do projeto, não do plugin: o `AGENTS.md` do particles pede `typecheck` no hadrons, que não tem esse alvo.

Uma revisão independente antes do merge achou a trava de script barrando código do projeto (nome com `tmp`, outro worktree, palavra num commit), o aviso de commit do implementer pulado em mudança só de Markdown, a mensagem do `remove` convidando a descartar sem a condição, o primeiro arquivo da lista com a letra cortada e a trava do registro capaz de estourar o tempo do início da sessão; todos corrigidos, com testes.


## Bloco que não pode commitar (26/12/2026, 0.33.1)

A trava da 0.33.0 que segurava o implementer até commitar prendeu um agente de bloco cuja tarefa dizia para nunca commitar e cujas permissões negavam `git commit`: ele reenviou o relatório até a trava ceder depois de três tentativas. Agora a trava pede o commit uma vez só, diz que, se a tarefa proíbe ou o commit é negado, o bloco põe o trabalho em stage (ou deixa como está, se até isso for negado) e diz no relatório onde ele está, e deixa passar na hora o bloco cujo trabalho está todo em stage.


## Perguntas que não eram para a pessoa e o roteiro de teste (27/12/2026, 0.34.0)

Três falhas vistas na sessão do DEV-1006. O OK para commit, push e para quebrar a API pública continua com a pessoa; isto é só sobre perguntas desnecessárias e o que entregar antes do OK.

1. **Perguntou se mudanças eram breaking no changelog** (lacuna). `writing-changelogs`: classificar é decisão técnica do agente, pelo que o código do consumidor atingiria e pelo `published.mjs`, dita numa linha do relatório. Um tipo que só a biblioteca monta e lê (um pedaço de stream que o consumidor nunca constrói) não quebra nada. O OK da regra base 4 é para fazer a quebra, antes do código, e não se pede de novo para registrar a entrada. `asking-questions` também tira da lista de perguntas toda classificação técnica que o código responde.
2. **Pediu de novo um teste que a pessoa disse várias vezes não conseguir fazer** (lacuna). `asking-questions`: o que a pessoa disse não conseguir fazer não é pedido de novo; o agente faz a checagem mais próxima (outro modelo ou provedor disponível, um mock), diz o que ficou sem checar e registra no plano em `Limits:`, linha nova do estado (lida como campo próprio, e mantida quando `merge-block-states.mjs` refaz o estado, como a linha `Reviewed:`), para a próxima sessão também não pedir.
3. **Pediu o commit sem subir o ambiente visual nem listar o que testar** (lacuna). O plano ganhou a seção "Manual test"; para mudança visível, `handling-requests` (inclusive no modo staged, antes de perguntar sobre o commit) e `delivering` sobem o Storybook e os playgrounds nas portas do checkout e mandam a lista numerada (onde abrir, o que fazer, o que ver). O `ready.mjs` recusa a entrega visível com a seção vazia, em projeto com Storybook ou playground configurado (planos de antes da 0.34.0 ganham a seção no fim).

Uma revisão independente antes do merge achou a linha `Limits:` lida como continuação das decisões pendentes, a linha perdida ao refazer o estado, uma frase que podia ser lida como dispensa do OK para quebrar a API e a trava do roteiro valendo em projeto sem servidor de interface; todos corrigidos, com testes.


## Onde mora o componente, e o espaçamento na checagem de tela (27/12/2026, 0.35.0)

Pedido do Vitor: as regras de reaproveitar componente e de espaçamento proporcional valem para o plugin, e o particles reaproveita depois com uma skill que sugere issue no Jira pelo conector da Atlassian. A 0.32.0 já tinha as duas em `composing-screens`; faltava o caminho genérico para a issue e a checagem.

1. **Onde o componente mora** (lacuna). `checks/component-home.mjs <pacote ou tag>` diz `workspace` (pacote ou tag deste repositório, inclusive ainda não commitado), `organization` (nome ou endereço do repositório bate com `reuse.orgScopes`, escopos npm ou endereços como `bitbucket.org/acme` em qualquer forma, https, ssh ou `git@host:org`, sempre em limite de caminho; ou uma tag declarada num pacote instalado da organização), `external` ou `unknown` (sem escopos: perguntar uma vez), e o próximo passo de cada um.
2. **A issue em outro repositório da organização** (lacuna). `reuse.requestSkill` nomeia uma skill do projeto que redige ou abre a issue (o particles vai pôr a do Jira); sem ela, a issue vai redigida na resposta. Nos dois casos a issue só é aberta com o sim da pessoa, e o registro de decisão é oferecido, não escrito sozinho. `recording-decisions` registra a lacuna e o contorno numa decisão, substituída quando a issue entra.
3. **Espaçamento e layout na checagem** (lacuna: a regra estava só em `composing-screens`). `checking-ui` lê nos prints o espaçamento por nível, padding igual ao gap interno, alinhamento, preenchimento à toa, mudança de tamanho quando um controle aparece, segunda área de rolagem e rolagem lateral; o revisor trata essas regras como regras do projeto quando ele tem `composing-screens`.
4. **Skills de uso** (lacuna). `authoring-skills`: quando as skills de uso já carregam temas transversais, especializá-las e mover cada tema para a skill de tema que já existe (arquitetura, setup), completando o que faltar, em vez de criar skills de uso novas.

Uma revisão independente antes do merge achou escopos casando nomes parecidos (`@mk` com `@mkdocs`), o endereço ssh `git@host:org` sem casar, tag de biblioteca instalada da organização dada como externa, e textos que deixavam abrir a issue ou escrever o registro de decisão sem o sim; todos corrigidos, com testes. A própria rodada achou uma chave `reuse` repetida no modelo de config, que apagava as opções da varredura de repetição; um teste agora acusa chave repetida nos modelos. Na mesma revisão apareceu que as exclusões `:!**/dist/**` do `git grep` não pegavam pastas na raiz (`dist/`, `node_modules/`) sem a marca `glob`; `reinvented.mjs` e `component-home.mjs` passaram a usar `:(exclude,glob)`.


## Skill do assunto, não skill genérica (27/12/2026, 0.35.1)

Reforço do Vitor sobre a regra da 0.35.0: o excedente de uma skill de uso vai para a skill do assunto que ele trata (performance para a de performance, estrutura para a `*-architecture`, instalação para a de setup), nunca para uma skill genérica que junte sobras. O texto de `authoring-skills` agora diz isso com exemplos.


## Stories numa pasta, estilo com dono e componente novo comparado (27/12/2026, 0.36.0)

Três falhas vistas na sessão do DEV-1006, resolvidas de forma agnóstica de projeto e de framework.

1. **Vários arquivos de stories soltos na pasta do componente** (lacuna). `writing-stories`: um arquivo de stories ao lado do componente, o dele; os demais vão para `<componente>/stories/<categoria>/`. `checks/new-units.mjs` acusa o segundo arquivo ao lado (`files.storiesFolder` desliga).
2. **Arquivos de estilo compartilhados soltos** (lacuna). `composing-screens`: a regra fica no arquivo de estilo do componente que a usa; o que vários compartilham vira componente (quando descreve uma peça de interface) ou vai para a lib de fundamentos do design system (`designSystem.stylesHome`; no particles, o photons), como mixin ou classe importada. `new-units.mjs` acusa arquivo de estilo novo sem componente de mesmo nome fora dessa pasta (`files.componentStyles` desliga).
3. **Componente novo (observation) onde o card já servia** (lacuna: a checagem da 0.32.0 só olhava classes com nome de componente). `reinvented.mjs` lista cada componente que a mudança declara pela primeira vez, com os outros componentes do projeto para comparar; a trava de saída avisa uma vez por componente e o revisor bloqueia o componente que repete o trabalho de um existente, ou que não diz no relatório com qual foi comparado. `composing-screens` ganhou o passo "antes de um componente novo, compare".

Complemento do Vitor na mesma rodada: o problema é reuso mal feito, não ausência de reuso (estilo de card copiado na pasta do expansion, componente de observation onde o forms já usava o card, recurso do framework para estender não aproveitado). Pesquisa (fontes de 27/12/2026: documentação do Angular sobre herança de componentes e a API de composição de diretivas, do React sobre composição, do Lit sobre estilos, e Brad Frost sobre as camadas de um design system) virou `composing-screens/references/reuse.md`: o visual que é de um componente é dele e os outros usam o componente; o visual compartilhado que não é uma peça vai para a lib de fundamentos e o componente fica só com o esqueleto; e uma tabela de como cada framework constrói sobre um componente e o que é herdado. No Angular, `extends` herda entradas, saídas, bindings do host e ciclo de vida, mas o template é do filho e os estilos são declarados de novo no decorator do filho, então o filho aponta para o arquivo de estilo da base ou para a lib de fundamentos em vez de copiar as regras. O revisor trata reuso mal feito como achado. `asking-questions`: quando a pessoa aponta algo errado, o agente corrige ou pergunta se ela quer a correção; se parte não foi desta sessão, diz em poucas palavras e pergunta se inclui, sem se defender.

Revisão independente: o estilo só tem dono quando um arquivo de mesmo nome está ao lado (ou, num componente de pasta, quando o estilo leva o nome da pasta ou `index`), então `_card-frame.scss` na pasta do expansion é apontado; uma pasta `styles/` dentro dos componentes de uma lib também, só a do topo de um app ou pacote (`src/styles/`) conta como global. Stories numa pasta sem código de componente (um app de Storybook separado) e uma página `.mdx` ao lado das stories do componente não são apontadas. Componente novo não faz `reinvented.mjs` sair com erro (é para comparar). Mover estilos para a lib de fundamentos ou mudar outros componentes passa do pedido e é perguntado antes.

