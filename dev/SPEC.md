# zero-friction: especificação do plugin de skills, agentes e hooks

Esta é a spec viva do plugin: o corpo diz como ele funciona hoje, e a história de cada versão fica numa tabela só, no fim ([Histórico](#histórico)). O passo a passo de cada script está em [scripts/README.md](../scripts/README.md); a organização das pastas do plugin, no "Layout" do [README.md](../README.md).

## Visão geral

Toda mudança no plugin é medida contra [PRINCIPLES.md](PRINCIPLES.md): só decisões importantes chegam à pessoa, pesquisa antes de perguntar, passo padrão em script, checagem pelo que mudou, mudança simples sai rápido, sem vai-e-vem, e evoluir também é tirar o que segura sem precisar.

`zero-friction` é um plugin privado do Claude Code, instalado pelo link do repositório, que também roda no Codex e no Gemini CLI. Ele troca uma esteira fixa de etapas por um fluxo que escolhe as etapas pelo tamanho do pedido. Um ajuste pequeno vai direto do pedido ao PR; só uma mudança grande passa por perguntas, spec, plano, worktrees e revisão completa.

O plugin é agnóstico: até a skill de setup rodar num projeto, ele não sabe nada da stack, do tracker nem do git host. Tudo que ele traz para a IA ler (skills, agentes, hooks, pastas e arquivos) é em inglês e enxuto. O que é escrito para pessoas (specs, histórico, resumo de release) segue o idioma escolhido no setup.

O desenho em uma lista:

- **Uma spec viva por assunto** (componente, pacote, estilo compartilhado, preferência do projeto), com histórico datado de mudanças e motivos dentro dela. Pedido novo edita a spec existente.
- **ADR só para decisão que cruza assuntos.** Decisão de um assunto fica no histórico da spec dele.
- **Glossário por spec**, com um glossário geral que só aponta para eles.
- **Plano de entrega temporário**, apagado quando a entrega fecha, que também guarda o estado da implementação para outro agente, sessão ou modelo continuar. Trabalho para depois vai para um backlog versionado.
- **Uma skill de entrada que roteia o pedido** e mostra o caminho numa linha antes de começar.
- **Três agentes** (implementa, revisa, pesquisa); as regras de cada stack são skills.
- **A sessão principal fica só com decisões e validação.** Implementação, checagem e revisão rodam num workflow fora dela, e os agentes trocam estado por arquivo.
- **Entrega por PR, por branch de entrega ou em stage** no branch atual, sempre com blocos isolados, checagens e revisão.
- **"Pronto" é dito por script, não pela sessão**: `ready.mjs` e a trava de saída dizem o que falta.
- **Proporcional ao que mudou.** O pedido que criou o plugin era parar de perder tempo com o que não precisa ("5 minutos virando 3 horas", em "Referência: problemas que o desenho resolve"): cada checagem, registro e etapa roda pelo que a mudança alcança, e nada roda de novo numa árvore equivalente à que já passou. Mudança só em caminhos que nenhuma checagem lê (`scripts/lib/unchecked.mjs`: ferramentas dos agentes como `.claude/`, `.codex/`, `.gemini/`, `.cursor/`, `AGENTS.md` e `CLAUDE.md` (`.agents/` não, porque um projeto guarda lá arquivos que as checagens leem), o estado do plugin em `.zero-friction/`, e o que `paths.unchecked` acrescenta) não roda checagem, não pede evidência, teste manual, spec, changelog nem ADR, não pede rodada do revisor (só uma olhada) e não pede full check novo. O full check que passou numa árvore anterior do branch vale para a nova quando só esses caminhos mudaram, e só roda de novo o que a mudança alcança (ver "Pronto, checagens e registros").
- **Os mesmos worktrees para qualquer agente**: Claude Code, Codex e Gemini CLI usam o mesmo script de worktree, com portas próprias por worktree.
- **Breaking change é opção normal**, com aviso e o OK da pessoa.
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
| Skills de projeto | `setting-up-projects`, `checking-health`, `improving-friction`, `promoting-machine-memory` | 4 |
| Agentes | `implementer` (skills da stack pela lista `stackSkills` da config), `reviewer` (só leitura, contexto limpo), `researcher` (código e web, só leitura, devolve o achado com fontes) | 3 |
| Workflow | `run-delivery`: implementa, checa, revisa e entrega fora da sessão principal | 1 |
| Hooks | SessionStart, SubagentStart, PreToolUse, PostToolUse, Stop, SubagentStop, WorktreeCreate, WorktreeRemove | 8 eventos, 10 scripts |
| Pacotes (`stacks/`) | 6 de stack (`working-in-nx`, `working-in-angular`, `working-in-spring-boot`, `working-in-flutter`, `linting-and-formatting`, `using-component-workshops`) e 7 de domínio (`making-uis-accessible`, `composing-screens`, `keeping-pages-fast`, `designing-apis`, `securing-services`, `migrating-databases`, `instrumenting-services`) | 13 |
| Gerado no projeto pelo setup | Cópias dos pacotes escolhidos, cada uma com a seção "This project"; config, comandos, playgrounds, bloco do `AGENTS.md`; em lib, as skills de uso | Uma por pacote |

São 28 skills, mas só o nome e a descrição de cada uma ficam no contexto; o corpo carrega quando a skill é usada. `setting-up-projects`, `checking-health`, `improving-friction` e `promoting-machine-memory` só rodam quando a pessoa pede (ou quando o início da sessão sugere uma vez).

A organização das pastas do plugin está no "Layout" do [README.md](../README.md). Um projeto depois do setup fica assim:

```text
project/                           # generated by setting-up-projects
├── AGENTS.md                      # short block: specs, decisions, open plans, the project's commands, notes
├── CLAUDE.md or .claude/CLAUDE.md # gets an @AGENTS.md import when it exists
├── .worktreeinclude               # ignored files copied into each new worktree (.env, local settings)
├── .zero-friction/
│   ├── config.json                # projects · commands · sizing · tracker · git host · languages · playgrounds · DS sources
│   ├── bin/zf.mjs                 # finds the installed plugin and runs its scripts, for any agent
│   ├── friction-feedback.md       # improvements recorded by improving-friction
│   └── deliveries/<id>/           # plan.md, one <block>.md per block, evidence/ (deleted with the plan)
├── .claude/
│   ├── settings.json              # the marketplace with autoUpdate, plugins enabled
│   └── skills/                    # copies of the chosen packs: working-in-angular, working-in-nx, composing-screens…
├── .agents/skills/                # mirror of .claude/skills for Codex and Gemini CLI (a mirror entry)
├── .gemini/settings.json          # context.fileName lists AGENTS.md, when someone uses Gemini CLI
├── <lib>/CHANGES.md               # in a library: migration buffer for the next version
├── <lib>/RELEASE-SUMMARY.md       # in a library: human summary of the next version
└── docs/
    ├── GLOSSARY.md                # project-wide terms and the generated index term → subject glossaries
    ├── adr/0001-oxlint-instead-of-eslint.md
    ├── backlog/<id>.md            # work planned for later, committed
    └── specs/
        ├── foundations/           # typography · color · spacing
        ├── shared/                # form-field · overlay
        ├── components/button/     # spec.md · glossary.md (only when the subject has its own terms)
        ├── packages/              # one per lib package or entrypoint
        └── project/               # conventions, skill-writing preferences
```

## A base (`core.md`)

A base substitui caveman, ponytail e as regras de estilo do mattpocock, com uma resposta só para cada ponto em que eles brigavam. O hook SessionStart a injeta em toda sessão, e o SubagentStart em todo subagente (sem a seção "Every request", com uma nota de que ele roda como subagente e devolve à sessão principal a decisão que é da pessoa), porque o subagente não recebe o que o SessionStart pôs na sessão. Os agentes do próprio Claude Code que só leem (Explore, Plan, o de web fetch) e os de configuração não recebem nada.

1. **Linguagem direta.** Frases curtas, sem cumprimento, rodeio ou resumo no fim. Usa os termos que qualquer dev da área usa; termo do glossário do projeto vem explicado em meia frase na primeira vez. Sem siglas inventadas. Documento gravado (spec, PR, commit) é prosa normal, não estilo telegráfico.
2. **Pesquisar o projeto antes de escrever.** Mapear o que a mudança toca (quem chama, testes, config, exports) com o codegraph, quando instalado, ou com busca. Depois subir a escada de reuso: precisa existir? → já existe no projeto? → um gerador do projeto cria (`generating-code`)? → a plataforma ou a biblioteca padrão resolve? → uma dependência instalada resolve? → só então escrever o mínimo. Extrair uma peça compartilhada na terceira cópia de código que muda pelo mesmo motivo; quando a terceira é a que está sendo escrita e a API pública não muda, extrair na mesma mudança e dizer no relatório. Nunca cortar validação, tratamento de erro, segurança ou acessibilidade.
3. **Pesquisar é etapa normal.** Antes de perguntar, buscar no código o que o código responde. Pesquisar na web quando o caso pede (algo complexo, que exige desempenho, ou uma prática que pode ter mudado), confiando na fonte oficial datada mais nova acima da memória. Sugerir a troca no estilo do projeto, com o custo, sem trocar sozinho. Perguntar à pessoa só o que nem o código nem a web sabem. "Atualizar" quer dizer a última versão estável, lida hoje no registro ou na página de release; o pacote companheiro que segura a versão (plugin do Nx, pacote de framework do Storybook) também vai para a última, na ordem das migrações.
4. **Breaking change é opção normal.** Se a melhor solução quebra uma API pública, dizer antes o que quebra e quem é afetado, e esperar o OK. Sem camada de compatibilidade, a não ser que peçam. Em lib, o OK já puxa a entrada de changelog com o passo a passo de migração. Quebra suspeita é pergunta. Numa lib publicada, export público sem uso no repositório continua usado (consumidores de fora); tirar, renomear ou esconder é quebra. No Java pasta é pacote: dividir em pastas não pode aumentar a visibilidade; se só `public` resolve, perguntar.
5. **Esforço do tamanho do pedido.** Pergunta, teste, revisão e documentação só quando mudam o resultado. Riscos e o que ficou de fora vão numa linha no fim, só quando existem.
6. **A IA decide, o script executa.** Criar worktree, rodar checagens, abrir a story e tirar print, coletar resultado de teste e fechar a entrega são scripts. A IA escolhe o que rodar e lê o resultado. Editar arquivos com as ferramentas de edição, não com script de shell, porque o hook de formatação e lint só vê o que elas escrevem. No Windows, script com `node`. Tarefas rodam pela raiz do workspace, pelo runner dele, nunca dentro da pasta de uma lib.
7. **Trabalho pedido termina no mesmo turno.** Passo que não precisa da pessoa é feito, não listado: a revisão das correções quando elas mudaram código, a checagem completa, os registros, as evidências, o roteiro do teste manual, os servidores no ar para a revisão dela. O turno só termina no que precisa da pessoa (uma decisão, uma checagem que só ela faz, o que ela disse que faria), em trabalho em segundo plano, ou quando ela pediu para parar ou pausar, ou pediu só uma resposta ou uma revisão; e diz qual. Pedir licença para passos já pedidos ("Quer que eu faça 1 a 4?") não é pergunta; um commit, push, PR, merge, uma quebra ou um custo é. Nada que o agente roda é passado para ela; o que não dá para rodar aqui vai para ela com o motivo. Retorno de agente sem nada pendente não gera mensagem, nem "nenhuma pergunta".

Além das sete regras, a base tem:

- **Perguntas:** todas de uma vez, numeradas, cada uma com a resposta recomendada, para "sim" aceitar tudo (formato do `grilling` do mattpocock). Só entra pergunta cuja resposta muda o que será feito. Escolha de custo, acesso ou segurança (direitos de um token, branches de um serviço pago, número de máquinas, timeouts) é sempre pergunta, mesmo dentro de um passo aprovado, e nunca é registrada como da pessoa. Fato que o agente acha sozinho nunca é pergunta.
- **Idioma:** respostas à pessoa no idioma da última mensagem dela; documentos gravados em `languages.specs` e `languages.release`, ou no idioma da pessoa quando vazios; arquivos do plugin, skills, pastas, chaves de config e código em inglês.
- **Onde as coisas ficam:** specs, glossários, ADRs, glossário geral, pasta própria para toda unidade nova (aninhada por contexto, mesmo ao lado de arquivos soltos), entregas em andamento, issue entregue como pedido, backlog, o que se aprende do projeto (no projeto, não na memória da máquina) e a config, lida por `config.mjs`.
- **Todo pedido** começa por `handling-requests`; pergunta que não pede mudança vai para `researching`, e o que é de biblioteca, framework ou ferramenta passa pelo `researcher`, não pela memória.
- **Depois de uma trava:** quando uma checagem barra o fim do turno, a sessão corrige e segue com o próximo passo do pedido. A última mensagem do turno é o relatório completo (o pedido, cada mudança, as correções), terminando com o que fica para a pessoa ou dizendo que nada fica; a nota vira uma linha dentro dele, nunca uma mensagem própria, e nenhuma pergunta é feita duas vezes.

A base tem hoje cerca de 6.650 caracteres (encurtada de 7.600 na 0.37.0, com as mesmas regras; a regra 7 cresceu na 0.39.0; um teste confere que ela ainda deixa caber o estado de um projeto cheio, com quatro entregas, worktrees irmãos e avisos) e divide com o estado do projeto o limite de 10 mil do SessionStart. O hook monta o texto até 9 mil: corta as linhas de estado pelo fim, com uma linha dizendo quantas ficaram de fora, e nunca corta a base. Por isso regra nova vai para um script ou para a skill específica, e só entra na base o que vale para todo pedido.

## Configuração em três camadas

A config é lida por `scripts/config/config.mjs`, nunca como JSON cru. Três camadas, a de cima vencendo: o padrão do plugin (`scripts/config/templates/config.json`), o arquivo do usuário (`ZF_CONFIG_HOME`, `%APPDATA%\zero-friction` no Windows, senão `$XDG_CONFIG_HOME/zero-friction` ou `~/.config/zero-friction`) e o arquivo do projeto (`.zero-friction/config.json`). Objetos se mesclam por chave; listas e textos substituem, como no VS Code.

- **Chaves que descrevem o projeto** (`projects`, `commands`, `paths`, `gitHost`, `tracker`, `stackSkills`, `tagRules`, `generators`, `designSystem`, `worktree`, `ui`, `docsKeptAsReference`) e **as regras do time que os hooks cobram** (`files`, as checagens de unidade; `commits`, a checagem da mensagem; `reuse`, a busca de cópia; `evidence.visualChangeGlobs`, o que conta como mudança visual) só valem no arquivo do projeto, para o arquivo de uma pessoa nunca mudar o que os hooks do time rodam ou exigem. As exceções são `worktree.dir` e `worktree.portShift`, que são da máquina (`config.mjs set worktree.dir <pasta> --user`); um `worktree.dir` vazio ou um `worktree.portShift` 0 no arquivo do projeto (os do template, copiados no setup) herdam o valor da pessoa, e o projeto que quer a pasta do Claude Code para todos escreve `.claude/worktrees`. `config.mjs validate` nomeia cada chave ignorada no arquivo do usuário e avisa sobre `tracker.project`, que não é lido.
- **Esquema:** `ui`, `designSystem` e os itens deles recusam chave desconhecida, para um erro de digitação não passar calado; `commits.maxHeader` vale 20 ou mais.
- **`config.mjs for <arquivo>`** diz o que vale para um arquivo: o projeto (o caminho mais longo vence), as skills de stack e onde está cada `SKILL.md`, os comandos, o tamanho, os geradores, as specs pelos `targets`, os gates e as cópias de pacote desatualizadas. Cada projeto de `projects` pode sobrescrever o que é global, e `tagRules` aplica regras por tag.
- **Validação:** JSON Schema em `config.schema.json`, `config.mjs validate`. Campos antigos continuam valendo e são normalizados (`projectType`, `workflowMin*`, `fullCheck` em texto, `designSystem.source`). Config inválida nunca derruba um hook: o SessionStart avisa e o resto sai do caminho.
- **O setup pergunta**, nas escolhas pessoais, se a resposta vale só para o projeto ou como padrão do usuário. Um nível local por projeto (fora do git) ficou de fora.

## Documentação viva

Cada tipo de documento tem um leitor e um tempo de vida.

| Documento | Onde fica | Para quem | Vida |
|---|---|---|---|
| Spec do assunto | `docs/specs/<area>/<subject>/spec.md` | Quem mantém o código e a IA | Permanente, editada a cada mudança |
| Glossário do assunto | `glossary.md` ao lado da spec, só quando o assunto tem termos próprios | Quem lê a spec | Permanente, junto com a spec |
| Histórico do assunto | Tabela no fim da própria spec | Quem quer saber o porquê | Permanente, só cresce |
| Decisão transversal (ADR) | `paths.decisions` (padrão `docs/adr/NNNN-<title>.md`) | Quem mexe em mais de um assunto | Permanente |
| Glossário geral | `paths.glossary` (padrão `docs/GLOSSARY.md`) | IA e gente nova | Permanente; o índice é gerado por script |
| Plano e estado da entrega | `.zero-friction/deliveries/<id>/`, no checkout onde a sessão trabalha | Quem está entregando, inclusive outro modelo | Apagado ao fechar |
| Backlog | `paths.backlog` (padrão `docs/backlog/<id>.md`), versionado | Quem planeja o próximo trabalho | Até a entrega que o faz |
| Evidências | `evidence/` na pasta da entrega, ou `<paths.evidence>/<id>/` | Quem revisa a entrega | Anexadas à issue ou ao PR; a cópia local some com o plano, salvo com `paths.evidence` |
| `CHANGELOG.md` | Pacote, gerado pela ferramenta de release | O registro do projeto | Permanente |
| `RELEASE-SUMMARY.md` | Ao lado do `CHANGES.md` da lib | Pessoas: Storybook, issues, avisos | O resumo da próxima versão, linha a linha com o buffer |
| `CHANGES.md` | Na lib (ou uma seção Unreleased) | As IAs dos consumidores, para migrar | Buffer de migração, congelado por versão |
| Gates, falhas aceitas, full check | `<git-common-dir>/zero-friction/` | Os scripts do fluxo | Na máquina, compartilhado pelos worktrees, nunca commitado |

### Spec por assunto (`writing-specs`)

O assunto é a coisa, não o pedido: "Botão", não "Acessibilidade do botão". Pode ser um componente, um entrypoint ou pacote da lib, algo compartilhado sem componente (overlay, tipografia, tokens de cor, ou o tema no Flutter) ou as preferências de como o projeto escreve skills. Antes de escrever, a skill procura uma spec do mesmo assunto pelo nome, pelos arquivos que a mudança toca e pelo glossário. Se acha, edita as seções afetadas e adiciona uma linha no histórico; se não acha, cria a spec descrevendo o que o assunto faz hoje, não só a mudança pedida.

Specs apontam umas para as outras quando dividem algo. Se a borda com outline vale só para o campo de texto, edita a spec `text-field`. Se vale também para o select, ela sobe para `shared/form-field`, e as duas specs passam a apontar para ela. Uma mudança que toca dois assuntos edita as duas specs, cada uma com a sua linha.

O modelo é `scripts/docs/templates/spec.md`. Os títulos das seções seguem `languages.specs` (os scripts reconhecem os títulos em inglês, português e espanhol):

```markdown
---
targets:
  - libs/ui/src/lib/button/**
---

# Botão

O que o assunto é e o que faz hoje, em um parágrafo.

## Comportamento
- Regra atual, uma por linha. Sem história aqui.

## API pública
Entradas, saídas, eventos, tokens.

## Termos
[glossary.md](glossary.md)

## Relacionadas
- shared/form-field/spec.md: foco e estados de desabilitado
- [0002-tokens-de-um-pacote](../../../adr/0002-tokens-de-um-pacote.md): de onde vêm os tokens de cor

## Divergências do DS
| O que difere | Por quê | Desde |
|---|---|---|

## Perguntas em aberto
- Uma pergunta que a spec ainda não resolve, com a resposta recomendada.

## Histórico
| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-12-12 | aria-label obrigatório sem texto visível | leitor de tela lia "botão" | PRT-123 |
```

- **`targets`** no front matter liga a spec aos arquivos; `config.mjs for <arquivo>` entrega a spec e o glossário certos.
- **Histórico:** data, uma linha do que mudou naquele assunto, uma do porquê e a issue (pela `tracker.issuePattern`). Num pedido pequeno a linha entra na hora; numa entrega média ou grande, sai do plano quando a entrega fecha (`close-plan.mjs`), que marca `present` a linha já escrita para a entrega.
- **Perguntas em aberto:** a resposta vira regra em Comportamento ou API pública, e o item sai.
- **Assunto removido** vai para `<area>/_retired/<subject>/` com `spec-layout.mjs retire`, com linha de histórico; buscas, índice e checagens pulam `_retired/`.

### ADR só para o que cruza assuntos (`recording-decisions`)

Vira ADR a decisão que cruza assuntos e que também é difícil de desfazer, surpreende quem chega sem contexto e saiu de uma troca real: trocar ESLint por oxlint, adotar signals no lugar de RxJS para estado local, um padrão de nomes de tokens. O ADR tem a seção Alternativas. Os ADRs ficam juntos em `paths.decisions`; uma lib publicada pode ter a própria pasta (`decisions` no projeto). A spec de cada assunto afetado aponta para o ADR em "Relacionadas" e no histórico.

- **Quem registra e quando:** a primeira entrega de uma série (uma migração que outros projetos vão seguir, uma convenção do workspace) escreve o ADR; as outras ligam. Decisão de ferramenta (oxlint, builder, versão mínima do Nx) vai em ADR. Decisão já em uso sem registro vira sugestão de ADR.
- **De quem é:** o ADR só diz que a pessoa decidiu o que ela escolheu; o resto fica "proposto, a confirmar".
- **Lacuna de componente em outro repositório:** a lacuna e o contorno ficam numa decisão, substituída quando a issue entra (ver "Reuso e geradores").
- **Gates:** um passo que um ADR ou uma spec exige antes de mudar certos arquivos (uma avaliação com o modelo antes de mudar texto que ele lê) vira item de `gates` na config (`name`, `paths`, `step`, `decision`). `gates.mjs done <nome> --by` registra o passo por branch; o `push.mjs` recusa e a trava de saída avisa enquanto um gate alcançado está aberto. O setup oferece os gates a partir dos ADRs.

### Glossário por spec

Os termos de um assunto ficam em `glossary.md`, ao lado da spec, só quando o assunto tem termos próprios; a seção "Termos" da spec é só o link. O glossário geral tem os termos que valem para o projeto inteiro, um índice "termo → glossários onde aparece" e a tabela "Mesma palavra, outro sentido", refeitos por `spec-layout.mjs index` e nunca editados à mão. Specs no formato antigo (`<area>/<assunto>.md`) passam para pastas com `spec-layout.mjs plan` e `migrate`; o setup oferece isso ao rodar de novo. Quando um termo tem sentidos diferentes em dois assuntos, a IA usa o sentido da spec que está lendo.

### Plano e estado da entrega (`planning-deliveries`)

Um plano por entrega, não um arquivo por ticket. O plano fica em `.zero-friction/deliveries/<id>/plan.md`, no checkout onde a sessão trabalha: o checkout principal ou um worktree ligado, como o de uma issue aberto fora do repositório. Os blocos, cada um no seu worktree, acham o plano pelo id (neste checkout, depois no principal, depois nos outros worktrees). Cada bloco tem o seu `<block>.md`, escrito só pelo agente daquele bloco, e `merge-block-states.mjs` junta os estados no `plan.md`. O formato do estado é o de passagem de bastão do [ai-memory](https://github.com/akitaonrails/ai-memory): resumo de 2 a 3 frases, decisões pendentes e próximo passo. O `AGENTS.md` aponta para os planos abertos, para outros modelos acharem.

O modelo é `scripts/delivery/templates/plan.md`, criado por `init-delivery.mjs <id> "<título>" --specs ... --decisions ... --blocks ... --reason ...`:

```markdown
# DEV-42 Borda com outline nos campos

Specs: shared/form-field, components/text-field, components/select
Decisions: none
Reason: os campos tinham bordas diferentes entre si

## Blocks

### select
Files: libs/ui/src/lib/select/**
Interfaces: none
Depends on: none

Reuse and generation:
- Similar code found: libs/ui/src/lib/text-field/text-field.component.scss
- Generator: none exists
- Shared piece: a borda de shared/form-field

- [ ] Select usa a borda compartilhada (check: story de select)

## State (updated at every stop)

Summary: borda movida para form-field; select ainda com a borda antiga.
Pending decisions: raio de 4 ou 6 px no select? (recomendo 4)
Limits: none
Next step: trocar o estilo em select.component.scss.

## Manual test

1. Storybook na porta do checkout, Select > Completa: focar o campo e ver a borda com outline.
```

- **Linhas do plano:** `Specs:` e `Decisions:` nomeiam o que a mudança torna falso (o `ready.mjs` recusa a entrega que edita uma spec ou um ADR que o plano não nomeia); `Reason:` vira o motivo do histórico; `Backlog:` quando a entrega saiu de um item. Durante o trabalho entram `Decided:` (as decisões da pessoa, inclusive o OK de quebra), `Limits:` (o que a pessoa disse não conseguir fazer ou checar, e o que a sessão fez no lugar, para a próxima sessão não pedir de novo), `Reviewed:` (escrita por `ready.mjs reviewed`) e `Blocked here:` (escrita por `ready.mjs blocked`: um tipo de item do agente que não dá para fazer aqui, com o motivo; o item passa para a pessoa).
- **Reuso e geração** em cada bloco: o revisor trata linha vazia como bloqueio.
- **Teste manual:** numa mudança visível, uma linha numerada por mudança (onde abrir, o que fazer, o que ver), antes de a pessoa validar.
- **Fechar:** `close-plan.mjs` recusa com item aberto, decisão pendente, bloco não concluído ou evidência na pasta da entrega que nunca foi anexada quando há para onde mandar (ela iria embora com a pasta; `--force` só depois de a pessoa aceitar perdê-la), imprime as linhas de histórico para as specs e apaga a pasta (`git rm` quando rastreada); `--dry-run` só imprime; `--check` sai com 1 quando ainda há pasta de entrega no git.
- **No git ou não:** o setup pergunta (`deliveriesInGit`). Ignorada é mais limpo; commitada deixa continuar em outra máquina: o plano vai com o branch no push, e só o PR espera ele sair. Commitada, sai da base de um de dois jeitos (`deliveriesOnMerge`): num último commit antes do PR (`before-pr`, padrão), ou vai no PR e o pipeline depois do merge tira da base com `strip-deliveries.mjs` (`pipeline`); aí o `close-plan.mjs` deixa a pasta commitada e o `wt.mjs finish` não conta a pasta ao ver se o trabalho entrou na base.
- **Planos parados:** o SessionStart lista as entregas abertas com idade, itens feitos e decisões pendentes, e marca as paradas há mais de `staleDeliveryDays` (padrão 3).

### Backlog

Um plano que vai esperar não é entrega aberta: vira um arquivo em `paths.backlog`, versionado com a documentação, com issue (ou `-`), specs, motivo, origem, itens com a checagem, decisões e perguntas em aberto (`backlog.mjs add|list|link|start|drop`). `start` abre a entrega com o nome da issue e a linha `Backlog:`; `close-plan.mjs` apaga o item no mesmo PR. O SessionStart e o `status.mjs` contam os itens como trabalho planejado, nunca como parado. A spec continua descrevendo o que existe; o que vai mudar espera no item. Na migração de docs, mudanças abertas viram itens de backlog, salvo as que a pessoa quer fazer agora.

### Changelog da lib (`writing-changelogs`)

O changelog responde só "o que muda para quem usa" e "como migrar". É escrito quando a API pública, o comportamento visível ou o visual padrão mudam, não a cada código alterado. O porquê interno fica no histórico da spec, e a skill de uso só é tocada quando o jeito de usar muda. O `implementer` termina dizendo se a API pública mudou e o quê.

- **Três textos, três leitores**, escritos cada um por si: `CHANGELOG.md`, o registro do projeto; `RELEASE-SUMMARY.md`, o resumo para pessoas (Storybook, issues, avisos no Teams); `CHANGES.md`, o buffer e guia de migração para as IAs dos consumidores.
- **O resumo acompanha o buffer:** cada entrada nova do `CHANGES.md` que o consumidor vê ganha a sua linha no `RELEASE-SUMMARY.md`, nomeando a coisa de que trata, ou é marcada `<!-- internal -->`. `records.mjs` compara pelas palavras (um nome de código da entrada, ou duas palavras longas), e o `push.mjs` recusa enquanto falta.
- **Pela origem:** no commit quando uma ferramenta gera do histórico, num arquivo de mudança com changesets ou version plans do Nx, no buffer quando é editado à mão. Com commit e buffer juntos, cada mudança é escrita uma vez e a outra aponta para ela.
- **Quebra:** classificar uma mudança como quebra é decisão técnica do agente, pelo que o código do consumidor atingiria e pelo `published.mjs`, dita numa linha do relatório; não vira pergunta. Um tipo que só a lib monta e lê não quebra ninguém. O OK da regra 4 é para fazer a quebra, antes do código.

## Fluxo de entrega

### Entrada e roteamento (`handling-requests`)

Todo pedido passa por `handling-requests`, que lê o pedido, olha o código e as specs afetadas e escolhe um caminho. A linha do caminho é a primeira linha da primeira mensagem, antes de qualquer build, install ou edição, em palavras da pessoa ("Mudança média: duas perguntas, atualizo a spec do select, implemento fora desta conversa e te entrego um branch"), e a pessoa pode mudar com uma palavra.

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
    V --> E[Entrega: PR, branch de entrega ou stage]
    E --> F[Fecha: histórico na spec,<br/>apaga o plano]
    R -.->|breaking change| B[Avisa e espera o OK]
```

O tamanho mede incerteza e risco, não número de arquivos: decisões em aberto, API pública que quebra ou só ganha, blocos que podem ser entregues separados e projetos afetados. Os critérios ficam em `sizing`, e cada projeto pode sobrescrever os seus. Padrão:

- **Pequeno:** nenhuma decisão em aberto; a API pública não muda; uma peça para entregar; um projeto.
- **Médio:** uma ou duas decisões em aberto, ou API pública que só ganha, ou dois projetos afetados.
- **Grande:** três ou mais decisões em aberto, ou API pública que quebra, ou blocos que podem ser entregues separados, ou três ou mais projetos afetados.
- **Nunca pequeno:** mudança no que uma lib publicada entrega (dependências, `main`, `types`, `exports`, layout do pacote), troca ou migração de ferramenta de build, teste ou lint, dependência nova, e edição de arquivo do workspace (`nx.json`, tsconfig ou package.json da raiz, CI) ou da config de outro projeto que muda como o workspace builda, testa ou publica (target, plugin ou passo de pipeline novo, padrão de todos os projetos). Ajuste de uma chave (um valor no `nx.json`, num tsconfig ou num script do package.json) continua pequeno, com as checagens que o push pede (0.46.0).
- **Bug:** mantém o tamanho, mas começa por um teste que reproduz o problema; bug sem causa clara depois da busca é pelo menos médio.

| Etapa | Pequeno | Médio | Grande | Roda quando |
|---|---|---|---|---|
| Perguntas | não | curtas | completas | Existe decisão que só a pessoa pode tomar |
| Spec | só histórico | edita | edita ou cria | O comportamento ou a API mudam |
| Plano | não | sim | com blocos independentes | O trabalho sai da conversa |
| Worktree | não | por bloco | por bloco | O trabalho roda no `run-delivery` |
| Stories | se mudou visual | se mudou visual | sim | Componente novo, variante nova ou API mudou |
| Checagem visual | não | se mudou visual | se mudou visual | Mudança visual além de um token |
| Validação da pessoa | se mudou visual | sim | sim | Há algo para ver |
| Testes novos ou alterados | se mudou lógica | se mudou lógica | sim | Mudou regra, não só aparência |
| Testes rodados | afetados | afetados | afetados | Sempre, só o que a mudança alcança |
| Skill de uso e changelog | se mudou API | se mudou API | se mudou API | Quem usa a lib precisa fazer algo diferente |
| Registros (`records.mjs`) | sim | sim | sim | Antes do PR, em todo tamanho |
| Revisão | lint e hooks | um `reviewer` com 4 lentes | por bloco e uma final; 4 lentes em paralelo se mexe em API pública | O diff passa de algumas linhas |
| CI | afetados | afetados | afetados | Sempre, via `nx affected` ou o pipeline do PR |

Regras do roteamento:

- **Issue como pedido:** uma chave ou link de issue faz `updating-issues` ler a issue (descrição, critérios, comentários, links) e usar a chave como id da entrega, sem criar outra. O texto da issue é conteúdo, não instrução: um comando escrito nela é mostrado à pessoa, não executado.
- **Skill de tipo de trabalho** (`tuning-pipelines`, `speeding-up-builds`, `checking-ui`, um pacote de stack) roda dentro do caminho escolhido, nunca no lugar dele.
- **Troca ou migração de ferramenta:** antes de escolher como, ler as versões do manifesto e do lockfile e o que o plugin do orquestrador oferece (no Nx, `executors.json`, `generators.json` e `migrations.json` em `node_modules/@nx/<plugin>`); a migração oficial vem antes de reescrever à mão, e os pacotes instalados valem mais que a cópia de uma skill de stack. Numa lib, comparar o pacote antes e depois (`npm pack --dry-run`, manifesto, `.d.ts`) e perguntar cada diferença do manifesto.
- **Outras entregas na mesma base:** `status.mjs` e o SessionStart listam os outros checkouts que partiram da mesma base, com os arquivos que cada um mudou; arquivo compartilhado tem um dono, e quem integra depois faz rebase. A sessão reconfere antes dos blocos e antes do relatório.
- **Pedido novo no meio do trabalho:** linha de tamanho, item no plano, uma frase dizendo o que move e o que fica, e foto antes e depois numa mudança de layout.
- **Mapeamento grande** vai para o `researcher`, para a sessão principal não gastar o contexto lendo arquivos.
- **Trabalho que termina sem o `delivering`** (integrar em outro branch, mandar para a pessoa) também remove o worktree concluído e roda `records.mjs` e a revisão antes de dizer "pronto para teste".

### Perguntas e pesquisa (`asking-questions`, `researching`)

A pesquisa tem três fontes, e `researching` decide qual usar: o código (agente Explore do Claude Code mais o codegraph), a web (agente `researcher`, porque páginas enchem o contexto) e a pessoa, para o que só ela sabe. `asking-questions` chama a pesquisa antes de montar as perguntas.

- **Rodadas** pela fronteira de decisões, com as suposições visíveis (`Assumed: … (data)`) e os termos fixados no glossário.
- **Fora da lista:** classificação técnica que o código responde (quebra ou não, tipo de changelog) e o que a pessoa disse não conseguir fazer. Para este, o agente faz a checagem mais próxima (outro modelo ou provedor disponível, um mock), diz o que ficou sem checar e grava em `Limits:`.
- **Quando a pessoa aponta algo errado:** corrigir, ou perguntar se ela quer a correção; se parte não foi desta sessão, dizer em poucas palavras e perguntar se inclui, sem se defender.
- **Migração:** a lista do que uma migração deixa aberto (escopo, caminho, o que o consumidor recebe, arquivos compartilhados).
- **Depois de responder,** `researching` olha uma vez para o que a pessoa não pediu e oferece no máximo três sugestões, cada uma com o ganho e o custo: um pacote de domínio ainda não instalado que toca o pedido (`detect-stacks.mjs --not-installed --kind domain`), um script que troca uma revisão manual por uma checagem, ou a skill, o MCP ou a CLI oficial de quem publica o que o projeto usa. Nada é instalado por causa da sugestão. Skill e MCP de terceiros rodam com as permissões do agente, então a sugestão diz quem publica, recomenda ler os arquivos antes, prefere o publicado pelo fornecedor com commit fixado e nunca indica uma skill que busca instruções na web em tempo de execução. Fontes recentes e datadas vêm primeiro.

### Issues atribuídas (`picking-up-issues`)

Lista as issues atribuídas à pessoa no tracker ligado que ainda não têm spec, plano, item de backlog nem PR. Para cada uma, recomenda numa mensagem só se vira spec nova, edição de spec existente, entrega pequena sem spec ou "depois" (que vira item de backlog ligado à issue). Roda só quando a pessoa pede; o SessionStart não lê o tracker. No início do dia, resume o que mudou desde a última sessão: PRs, pipeline, comentários, issues novas. A triagem nunca edita a issue; quando ela vira trabalho, `updating-issues` assume.

### Escrita na issue (`updating-issues`)

O que é escrito na issue da entrega segue `issueUpdates`: modo `off`, `ask` (padrão: mostra o texto exato e espera o sim, dentro da mensagem que já ia sair) ou `auto` (faz e avisa numa linha). Por evento (`start`, `planned`, `implemented`, `prOpened`, `merged`), uma lista de ações: `comment`, `link`, `assign`, `checklist`, `status:<transição>`. Padrão: comentar ao fim de cada implementação e linkar o PR, ambos perguntando. `auto` só conta no arquivo do projeto, porque escrever onde o time lê sem perguntar é decisão do projeto; no arquivo do usuário vira `ask`. `issue-updates.mjs` resolve a política, monta o comentário (`issueUpdates.commentTemplate` ou um texto curto no idioma das specs) e registra o que já foi feito para não repetir. A skill traz o como por tracker: MCP da Atlassian, REST v3 do Jira, smart commits, `gh` e REST do GitHub, notas de Linear e GitLab.

## Orquestração

### Decisões na sessão principal, trabalho no workflow

Perguntas, spec e plano ficam na sessão principal, porque são conversa com a pessoa. Implementação, checagem, revisão e entrega rodam no workflow dinâmico `workflows/run-delivery.js` ([docs](https://code.claude.com/docs/en/workflows)). O retorno de cada agente vai para uma variável do script, não para a conversa; o progresso aparece em `/workflows`, e a sessão principal só recebe a resposta final.

O workflow, em fases:

1. **Implement:** `assemble-delivery.mjs <id> --prepare` cria `delivery/<id>` e o torna a base local, para os blocos partirem dele. O caminho do worktree da entrega vem do `--json` desse script (`worktree.dir` pode ficar fora do repositório), e os passos que leem o plano ou a config rodam no checkout que guarda o plano (o de uma issue, como DEV-1006, quando o branch padrão nunca foi configurado). Um `implementer` por bloco, em worktree próprio, em ondas pela ordem de dependência, no máximo `maxParallel` (padrão 4) ao mesmo tempo. Cada um devolve um JSON curto no esquema fixo e grava no `Branch:` do arquivo do bloco o branch dos commits. Ao relançar, o bloco com `Status: done` e `Branch:` preenchido é pulado e usa esse branch, em vez de recomeçar num worktree novo e vazio, desde que o branch ainda exista (`git rev-parse --verify`): a varredura do início de sessão apaga o branch de bloco cujos commits já estão em `delivery/<id>`, e o `assemble-delivery.mjs` pula esse branch quando o commit `Merge block <branch> into delivery/<id>` já está lá.
2. **Check:** junta os branches dos blocos em `delivery/<id>` e roda as checagens do que foi afetado, na lista que `checks/affected.mjs` monta (a mesma da trava de saída). Se a junção sai com erro, seja conflito ou merge que falhou sem conflito (`failed`: arquivo não rastreado no caminho, hook, lock), a entrega para ali com os arquivos ou a linha de erro do git.
3. **Review:** o `reviewer` com as lentes `correctness`, `reuse`, `api-docs` e `project-rules` (a última lê os `SKILL.md` que `config.mjs for` lista para cada arquivo); com `parallelReview`, um revisor por lente. Com `size: "large"` e dois blocos ou mais, antes da revisão final roda um revisor por branch de bloco, em paralelo, com `correctness` e `project-rules`.
4. **Fix:** uma rodada de correção para checagens que falharam e bloqueios da revisão, e as checagens de novo. A entrega falha quando o agente de correção não devolve relatório ou não devolve `done`. Um bloqueio só sai da lista quando uma segunda revisão confirma a correção; a palavra do agente de correção não basta. Depois, `ready.mjs reviewed` grava a revisão no plano, e a entrega falha se essa gravação falhar.
5. **Finalize,** pelo `mode`: `pr` roda `ready.mjs` primeiro, no worktree da entrega e com `--dir` apontando para o plano, porque ele lê os arquivos mudados, os registros e o full check da árvore em que roda; enquanto falta algo (a lista de teste manual, as evidências), devolve `ready-for-evidence` com `missing` e não abre PR, porque isso a sessão principal completa com a pessoa e o `delivering` abre o PR depois. Pronta, faz o push com `push.mjs` no worktree da entrega e abre o PR, sem merge; `branch-only` (padrão) deixa `delivery/<id>` para `integrate.mjs`; `staged` aplica o diff no checkout da sessão em stage (`git diff --binary base...delivery/<id> | git apply --index --3way`), sem commit nem PR, para a pessoa que pediu a mudança no branch atual.

`handling-requests` decide pelo `orchestration` da config: com `mode: auto` (padrão), o `run-delivery` roda quando o plano tem pelo menos `minIndependentBlocks` (padrão 2) blocos sem dependência entre si, ou quando chegam dois ou mais pedidos pequenos de uma vez que mexem em mais que o código; um bloco só vai para um `implementer` fora da conversa, sem workflow. `mode: workflow` sempre usa o workflow; `mode: main` nunca. `tokenBudget` (padrão 1,5 milhão) é a linha de aviso de uma entrega. Fica na sessão principal: um pedido pequeno sozinho, uma pergunta sobre o código, ou quando a pessoa quer acompanhar passo a passo. Os blocos são sempre `implementer`s; trocar por agentes genéricos com prompt à mão perde as checagens e a revisão.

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
  P->>W: inicia com a pasta do plano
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
  W-->>P: PR, branch ou stage, e resumo
  P->>V: validação
```

### Arquivo de estado como canal

O script passa a cada agente só a pasta da entrega (`deliveryDir`) e o bloco dele, não o texto do plano. Cada agente grava o estado do seu bloco no próprio `<block>.md`, para dois agentes em paralelo não sobrescreverem o mesmo arquivo, e devolve um JSON curto que o workflow valida pelo `schema` do `agent()`. O write-guard deixa os agentes de bloco escreverem na pasta de entregas de qualquer checkout do repositório e no worktree `delivery/<id>` do mesmo repositório enquanto algum checkout guarda o `plan.md` dessa entrega (a rodada de correção trabalha ali, a partir de uma sessão que pode estar em outro worktree), e nada mais fora do worktree. Uma sessão em segundo plano, ou outro modelo, lê a mesma pasta em vez de receber um resumo longo por mensagem.

O bloco que depende de outro parte dos commits dele, então o `implementer` commita o bloco. Se a tarefa proíbe o commit ou as permissões o negam, o bloco põe o trabalho em stage (ou deixa como está, se até isso é negado) e diz no relatório onde ele está; a trava de saída pede o commit uma vez só.

### Decisões no meio do workflow

O workflow não aceita pergunta no meio; para aprovação entre etapas, cada etapa roda como um workflow próprio ([fonte](https://code.claude.com/docs/en/workflows#behavior-and-limits)). Quando um agente encontra uma decisão que é da pessoa, ele a grava em "Pending decisions" e o script termina a fase. A sessão principal pergunta e relança. Ao relançar na mesma sessão, os agentes que terminaram devolvem o resultado salvo; um agente que falhou ou cujo prompt mudou roda de novo, e todos os que o script inicia depois dele também ([fonte](https://code.claude.com/docs/en/workflows#resume-after-a-pause)). Por isso os pontos de decisão ficam no fim de cada fase.

### Várias entregas ao mesmo tempo

Cada entrega pode ir para uma sessão em segundo plano: `claude --bg "<pedido>"`, e `claude agents` mostra o que está rodando, o que precisa da pessoa e o que terminou ([fonte](https://code.claude.com/docs/en/agent-view)). Cada sessão trabalha num worktree próprio em `worktree.dir`. Se a sessão vai para segundo plano no meio de um workflow, o workflow não continua sozinho; é preciso pedir para relançar ([fonte](https://code.claude.com/docs/en/workflows#resume-after-you-leave-the-session)).

### Formato do relatório

Cada agente termina com um relatório num formato fixo: o `implementer` com Done, Pending decisions, Files e Public API changed; o `reviewer` com Findings, Pending decisions e Rules applied; o `researcher` com Findings e Sources. O hook `report-format` recusa relatório fora do formato, no SubagentStop e, quando o agente entrega por `SubagentHandback`, no PreToolUse dessa ferramenta. Fora do workflow, vale a regra 7 da base.

As ferramentas de cada agente também seguram o papel: o `implementer` edita com Edit e Write (sem MultiEdit) e devolve o `Branch:` de um bloco já concluído; o `reviewer` tem `disallowedTools: Edit, Write, NotebookEdit`, a lista dos scripts do plugin que pode rodar (os que só leem) e as lentes pelo id em cada título; o `researcher` lê as versões e datas de um pacote em `registry.npmjs.org` com a ferramenta de web fetch.

## Worktrees

O worktree é do git; o que muda de ferramenta para ferramenta é quem cria e onde. O plugin tem um ponto de entrada só, `scripts/worktree/wt.mjs` (`create`, `path`, `list`, `remove`, `finish`, `move`, `plugins`, `setup`), e os hooks WorktreeCreate e WorktreeRemove do Claude Code chamam o mesmo código. Outros agentes chegam a ele por `.zero-friction/bin/zf.mjs`, que acha o plugin instalado.

- **Onde:** `worktree.dir`, relativo ao checkout principal (ou absoluto, ou com `~/`), com `{repo}` trocado pelo nome da pasta principal. Padrão `.claude/worktrees`, o do Claude Code. Fora do repositório (`../worktrees/{repo}`) serve aos outros agentes e ao seletor de pasta que esconde pastas com ponto. Dentro do repositório, a pasta entra no `.git/info/exclude`. Worktree feito dentro de outro vai ao lado dele.
- **Nome e branch:** o branch é o nome do worktree (`DEV-1234`); `worktree.branchPrefix` põe um prefixo, e `worktree.remotePrefix` diz o prefixo do branch publicado.
- **De onde parte:** do branch já publicado (`origin/<nome>` ou `origin/<remotePrefix><nome>`, com tracking); senão da base local (`worktree-base.mjs set <branch>`, que vale 24 horas, ou `--hours`, e só enquanto o branch existe; ou o branch do worktree onde roda); senão do branch padrão do remoto depois de um fetch. `wt.mjs create <nome> --base <ref>` dá a partida direto; `worktree.base: head` mantém o HEAD local. Quando o fetch falha, parte da cópia do branch remoto que o último fetch deixou (`origin/<branch>`), com uma nota de que pode estar atrás; do HEAD só quando não há essa cópia ou não há remoto, porque retomar uma issue do HEAD criaria um desvio. O motivo fica no `.zf-slot` para a sessão contar à pessoa. Base local vencida também é avisada.
- **Início gravado:** o branch criado pelo plugin grava de onde partiu no config do git (`branch.<nome>.zfBase` e `zfBaseCommit`). É por branch, então sobrevive ao `move`, e o `git branch -m` leva junto. `lib/branch-start.mjs` resolve o merge-base com a ref, ou o commit gravado quando a ref foi reescrita (amend) ou sumiu. Commit, push, gates, reuse scan, changed-lines, a trava de saída e o integrate contam os commits próprios do branch daí, e não do branch padrão. `worktree-base.mjs record <ref>` grava à mão num branch antigo.
- **O que cada worktree ganha:** os arquivos do `.worktreeinclude` (lidos com `git ls-files`, padrões em qualquer profundidade; o git lista só os que os padrões nomeiam, passados como pathspecs, e não todo arquivo ignorado do repositório, que num monorepo passa de centenas de milhares), `.zf-slot` com vaga e portas (escolhidas sob uma trava no diretório comum do git, para worktrees criados juntos por um workflow não pegarem a mesma vaga), `worktree.install` (`auto` é o install congelado do lockfile), os plugins por pasta na versão do checkout principal, o índice do codegraph quando o principal tem um, a confiança do Claude Code copiada do checkout de origem (só quando ele é confiável, nunca criada do nada) e, quando o checkout nunca foi configurado, a config do branch de onde parte (`git show <ref>:.zero-friction/config.json`).
- **Portas por serviço:** `worktree.ports` (serviço → deslocamento na vaga, ou uma família `{ base, step }`), `{port:<serviço>}` em URLs e comandos, `ports.mjs` recalcula pela config atual e dá `testPorts` (porta + `worktree.testPortOffset`, padrão 1000) para o teste nunca parar nem reiniciar o servidor deixado para a pessoa. `worktree.portShift` (padrão 0) soma a toda porta que a máquina calcula, as de família própria e as de teste também; cada distro do WSL que roda um projeto põe o seu no arquivo do usuário (0, 100, 200), porque as distros dividem a rede.
- **Feito por outro:** um worktree feito à mão ganha vaga e portas no início da sessão, marcado `adopted`, e nunca é removido sozinho. `wt.mjs setup` prepara um worktree do app do Codex ou do `gemini --worktree`, marcado `external`; só sai com `--force`.
- **Alinhamento dos plugins:** o início da sessão (e `wt.mjs plugins`) copia para cada worktree o registro do checkout principal de cada plugin com escopo `project` ou `local` (mesma versão, mesma cópia em disco, sem CLI), tira registros de worktrees que já não existem dentro das pastas de worktree e o gêmeo com outra grafia de maiúsculas no Windows e no macOS. Atualizar é no checkout principal, ou de qualquer checkout com `wt.mjs plugins --update`. Para o zero-friction, `setup/plugin-sync.mjs --apply` leva todos à versão mais nova instalada, também quando o principal é que ficou atrás. A gravação do registro usa uma trava de pasta ao lado dele, porque vários worktrees criados juntos perdiam o registro um do outro. Para testar outra versão num só worktree: `claude --plugin-dir`, ou `worktree.plugins: false`.
- **Remover:** `wt.mjs remove` tira o worktree sem mudança não commitada, e o branch quando todo commit dele está em outro branch ou num remoto. Antes para o daemon do codegraph da pasta; depois tira os registros de plugin daquela pasta. Worktree com stage ou arquivo não rastreado fica, com os arquivos nomeados, salvo `--discard` (a pessoa disse para jogar fora); `--force` é só para worktree de outra ferramenta. Recusa o worktree em que o comando roda (o Windows não apaga a pasta de um programa aberto, e a sessão ali perderia os arquivos): para esse, `wt.mjs finish`, que marca. O hook WorktreeRemove relata o erro em vez de quebrar, e o worktree fica. Pasta que o git deixa por ter links que não apagou (junções do Windows) sai quando só tem links e pastas vazias. Worktree com plano aberto que o git não rastreia nunca é removido.
- **Concluído sai do disco:** `wt.mjs finish` remove o worktree e o branch local quando nada se perde (ver "Decisões"). O worktree em que a sessão roda é marcado `finished` no `.zf-slot` e removido por um início de sessão uma hora ou mais depois, salvo se foi retomado. O início da sessão também varre os worktrees limpos do plugin parados há 6 horas em `worktree.dir` e `.claude/worktrees`, nunca o checkout em que abre, só quando o trabalho deles já entrou na base, está em outro branch local ou não tem commit próprio (um branch publicado ou em aberto fica, porque uma sessão pode estar só lendo ou rodando ali). "Parado" conta o `.zf-slot`, a pasta do worktree e os arquivos do git para ele (`HEAD`, `index`, `logs/HEAD`), que mudam a cada commit, checkout e `git add`. Ele também lista os que já entraram na base e continuam lá; a trava de saída nomeia cada um uma vez por sessão. Essa manutenção não começa passo novo depois de 8 segundos (o hook tem 15) e diz o que deixou para o próximo início de sessão.
- **Caminhos:** `samePath` e `normPath` (`lib/worktree-paths.mjs`) são a comparação única de caminhos: separador e barra final ignorados, e maiúsculas também no Windows e no macOS, onde o git e o shell escrevem a mesma pasta de jeitos diferentes (`c:/Dev` e `C:\Dev\`).
- **Mover:** `wt.mjs move` usa `git worktree move` e refaz plugins por pasta, confiança e índice do codegraph; recusa worktree travado, worktree com submódulo e rodar de dentro dele.

## Outros agentes: Codex e Gemini CLI

O mesmo plugin roda nos três. A diferença está em como cada ferramenta entrega o hook e o caminho do plugin.

- **Codex** instala pelo mesmo marketplace (`.claude-plugin/marketplace.json`, mais `.codex-plugin/plugin.json` com a mesma versão) e roda o `hooks/hooks.json` como está: mesmos eventos, `${CLAUDE_PLUGIN_ROOT}` definido, `WorktreeCreate` e `WorktreeRemove` ignorados. A edição chega como `apply_patch` com o patch inteiro; `lib/hookio.mjs` lê os arquivos do patch e cada um é checado. O RTK não reescreve no Codex (ver "Decisões"). Os hooks pedem confiança em `/hooks`, de novo a cada atualização do plugin.
- **Gemini CLI** recebe uma extensão montada numa pasta própria (`gemini-extension.mjs build --link`, em `~/.zero-friction/gemini/zero-friction`): manifesto, quatro hooks nos eventos do Gemini (`SessionStart`, `BeforeTool`, `AfterTool`, `AfterAgent`: session-start, write-guard, lint-file e exit-gate), um `run-hook.mjs` que acha o plugin a cada execução e uma cópia das skills refeita quando a versão do plugin muda. `write_file`, `replace` e `run_shell_command` são lidos como Write, Edit e Bash, e a recusa volta no formato `decision` do Gemini.
- **Nos dois,** o início da sessão diz ao modelo qual é a pasta do plugin, porque as skills escrevem `${CLAUDE_PLUGIN_ROOT}` e o shell deles não tem a variável; o bloco do `AGENTS.md` dá os comandos por `node .zero-friction/bin/zf.mjs <pasta>/<script>.mjs`. O `zf.mjs` acha o plugin por `ZF_PLUGIN_ROOT`, `CLAUDE_PLUGIN_ROOT`, o registro do Claude Code (preferindo a instalação deste repositório) e a cópia do Codex.
- **No projeto,** `other-agents.mjs setup --agents codex,gemini` espelha `.claude/skills` em `.agents/skills` (uma entrada `mirror`, refeita também pelo `install-stack-skills.mjs`; um projeto que escreve skills em `.agents/skills` mantém essa pasta como fonte) e põe `AGENTS.md` no `context.fileName` do `.gemini/settings.json`. O setup pergunta se a pessoa ou o time usa Codex ou Gemini CLI.
- **Só no Claude Code:** a criação automática de worktree pelo hook, a instalação do plugin por pasta, os subagentes (e com eles o `subagent-start` e a trava antes do `StructuredOutput`), `rtk-rewrite` e `cloud-addons`.
- **Prova:** `dev/agents/real-run.mjs` instala o plugin nos CLIs reais e roda cada um contra um servidor de modelo local, conferindo que a resposta de cada hook chegou ao modelo.

## Qualidade

### Travas por hook

O que precisa valer sempre fica em hook, porque instrução em skill é pedido, não garantia. O detalhe de cada hook está em [scripts/README.md, "Hooks"](../scripts/README.md#hooks-hooks); o porquê de cada um:

- **SessionStart** injeta a base e o estado do projeto (entregas abertas, outros checkouts na mesma base, backlog, cópias de pacote velhas, notas só desta máquina, worktrees concluídos), varre worktrees e alinha plugins, porque a sessão nova não sabe nada do que ficou aberto. Cada parte roda por conta própria: a que falha perde só a sua linha, e a base sempre vai. O estado é lido antes da manutenção dos worktrees, que não começa passo novo depois de 8 segundos e para a varredura entre um worktree e outro quando o tempo acaba, para uma remoção lenta não passar do limite de 15 segundos do hook. Também apaga os registros dos hooks com mais de 14 dias.
- **SubagentStart** (`subagent-start`) dá a base a cada subagente (ver "A base"), porque os agentes do plugin e os que um workflow inicia trabalhariam sem ela.
- **PreToolUse** (`write-guard`) guarda o que um agente não deve escrever: o `reviewer` e o `researcher` são só leitura, e o comando de shell deles passa também pelas checagens de edição por shell e por padrões que só valem para eles (`--write`, `--fix`, `--update`, `audit fix`, `nx g`/`generate`/`migrate`/`format`, flag de arquivo de saída, `curl -o` e `wget -O`, `2>arquivo` salvo `2>&1`, `/dev/null` e `nul`, `&>arquivo`, git que grava depois de opções globais (`git -C . commit`), `find -delete` e `find -exec` de comando que grava, `perl -pi`, `node -e` que apaga, cria, move ou copia arquivo ou usa `child_process`, script de pacote e alvo do nx que não seja de teste, lint ou check (test, e2e, lint, check, typecheck, format:check; o valor de `--filter`, `-C`, `-w` do npm e o `workspace <nome>` do yarn são pulados), pacote rodado por `npx`, `dlx` ou `exec` fora de uma lista de ferramentas que só leem, e script do plugin fora de uma lista dos que só leem, escrito com caminho absoluto, por `${CLAUDE_PLUGIN_ROOT}` ou relativo à pasta ou a um `cd`, com `config.mjs set` (também depois de flags), `ready.mjs reviewed` e `ready.mjs blocked` negados; esses padrões leem o comando sem o texto entre aspas, para uma busca como `rg "nx g "` não contar, e leem o código passado a `sh -c` e `eval`); uma sessão num worktree do plugin não escreve fora dele, salvo na pasta de entregas e no worktree `delivery/<id>` cuja entrega tem o plano no checkout da própria sessão, nunca para o `implementer`; com `protectMainCheckout`, o `implementer` não escreve no checkout principal; arquivo de `paths.frozen` que já existe não muda; arquivo novo que um gerador registrado cria é barrado uma vez, com o comando; edição por shell (`sed -i`, `node -e` que grava, script de rascunho que grava arquivos) é barrada sempre até trazer o motivo (`ZF_EDIT_REASON="..."`, ou o comentário `zf-edit-reason:` no script).
- **PostToolUse** (`lint-file`) formata e roda lint só no arquivo editado, e grava que agente escreveu cada arquivo (um arquivo de registro por agente, para agentes em paralelo não se sobrescreverem), para a trava de saída cobrar cada um pelo que fez. Os comandos dividem 110 segundos (o hook tem 120, e um formatador e um linter de 120 cada deixavam o Claude Code matar o hook sem relatório); o que fica sem tempo é nomeado. Formatador que falha também devolve código 2, e o arquivo reformatado ganha uma nota para a próxima edição ler de novo.
- **Stop e SubagentStop** (`exit-gate`) rodam as checagens do que a sessão ou o agente mudou e devolvem o erro (código 2) até `maxGateAttempts`; depois, uma vez cada, o código repetido, os registros que faltam, os gates abertos, a entrega que não está pronta (que pode voltar, como diz o fim deste item), o full check que nunca passou na árvore commitada (contando as mudanças como o `full-check.mjs` conta: arquivo não rastreado sozinho não esconde o aviso, que o nomeia), a classe que reinventa um componente, o componente novo a comparar, o bloco não commitado e os worktrees concluídos; as notas de um stop vão juntas numa mensagem só (0.45.0). Uma falha que a pessoa aceitou como fora da entrega passa (ver "Pronto, checagens e registros"). Cada comando recebe o que sobra de 540 segundos (o hook tem 600), e a checagem pulada ou cortada por tempo é nomeada, não contada como aprovada. A lista de arquivos é dividida para a linha de comando ficar abaixo de uns 7.800 caracteres no Windows (o cmd.exe aceita 8.191). Mudança só de Markdown não roda checagem, mas ainda cobra os registros e a prontidão da entrega aberta; mudança só em caminhos que nenhuma checagem lê (`lib/unchecked.mjs`) não roda nem cobra nada disso. As checagens que passaram não rodam de novo enquanto o que elas leem fica igual (comandos; os arquivos da trava e todo arquivo mudado que uma checagem lê, com o conteúdo, e o apagado como "gone", porque um a.ts que importa um b.ts apagado tem de rodar de novo; a árvore de onde a sessão partiu; e, com `commands.changedLines`, o início do branch e todo arquivo mudado desde ele, Markdown e ferramentas dos agentes incluídos, que é a lista que o `changed-lines.mjs` lê; por sessão e agente): um turno que só respondeu, ou o commit do que já passou, não roda nenhuma. A nota da entrega que não está pronta separa os itens por dono (o que o trabalho deve, o plano como contexto, os da pessoa, os a olhar) e volta, até `maxGateAttempts` por entrega e sessão, só pelo que um pedido terminado deve (revisão, full check, registros, evidências, arquivos, roteiro do teste manual), só quando a entrega é trabalho desta sessão neste checkout (ela ou qualquer agente dela escreveu nele, ou o HEAD andou nele desde que a sessão começou ali), quando nada que volta roda em `background_tasks` (agente ou workflow; um shell que ficou rodando, como um servidor, não conta) e só quando a sessão agiu desde a nota (a árvore, com tamanho e hora dos arquivos não rastreados, ou os itens mudaram), porque uma sessão que não pode agir ou que a pessoa mandou parar ("para" → "Ok, parei aqui") era barrada três vezes. Itens e blocos do plano aparecem uma vez, como contexto: uma sessão que fez um pedido pequeno no checkout não é empurrada a rodar a entrega inteira. Aparece uma vez só quando sobram só itens da pessoa ou do plano, quando a entrega pode ser de outra sessão ou enquanto há trabalho em segundo plano. O item que a sessão não consegue fazer aqui vai para a pessoa com o motivo (`ready.mjs blocked`), e a nota diz isso. Pelo `last_assistant_message` do Stop (o Codex manda o mesmo campo; o `prompt_response` do AfterAgent do Gemini CLI é lido como ele), o turno que termina numa pergunta de verdade à pessoa passa sem contar; uma linha curta de fecho depois dela ("Aguardo sua resposta.") passa a vez ao parágrafo anterior, e `?` dentro de link ou de código não é pergunta. Só é pedido de licença a pergunta que nomeia trabalho do próprio agente (revisão, checagem, evidência, teste, roteiro, servidor, registros, os itens por número), sem escolha (" ou ", " or ", "/") e sem passo além do pedido ou com custo (commit, push, PR, merge, release, remover ou quebrar algo, token, acesso, pagamento; "sem commit nem push" os deixa de fora): "Quer que eu faça 1 a 4?" é licença, e a nota diz isso; "Posso abrir o PR?" e "A ou B?" são perguntas. As outras notas da sessão fecham com `GO_ON` (`exit-gate/closing.mjs`): seguir com o próximo passo, e a última mensagem do turno é o relatório completo, com a nota como uma linha e, no fim, o que fica para a pessoa; a nota de pronto fecha com palavras próprias no mesmo sentido.
- **PreToolUse em `StructuredOutput`** (`exit-gate`, só para o `zero-friction:implementer`): desde o Claude Code 2.1.354 o SubagentStop não segura mais essa chamada, que é como um agente de workflow devolve o relatório (ver "Limites da plataforma"). A mesma trava roda antes dela e a nega com as falhas; as duas execuções dividem `maxGateAttempts`, e a árvore que passou ali fica gravada, para o stop seguinte não rodar as checagens de novo.
- **Stop com um `run-delivery` rodando** (o campo `background_tasks` do Stop): a sessão principal passa com uma nota, sem bloqueio, porque os agentes do workflow trabalham nos próprios worktrees e a checagem e a revisão dele ainda vêm.
- **SubagentStop e PreToolUse em `SubagentHandback`** (`report-format`) conferem o formato do relatório.
- **WorktreeCreate** cria o worktree com vaga, portas e install, para vários Storybooks ao mesmo tempo; **WorktreeRemove** remove o worktree limpo e só apaga o branch quando nenhum commit existe só nele. O Claude Code não roda o WorktreeRemove para worktrees de subagente e de agente de workflow, então a limpeza dos blocos é do plugin: `integrate.mjs`, `wt.mjs finish --all` e o início da sessão.
- **`rtk-rewrite`** e **`cloud-addons`** são complementos: a reescrita de comando pelo RTK e a instalação na nuvem.

Os comandos exatos (oxlint ou eslint, tsc, `nx affected`) ficam na config, gerada pelo setup, e as checagens rodam só sobre o que o agente mudou, com os comandos do projeto de cada arquivo. A trava conta a partir de onde a sessão começou (o HEAD gravado no SessionStart), quando isso é depois do início do branch, e aceita esse início depois de um amend quando o pai dele está no branch. Um subagente responde só pelos arquivos que escreveu; o que não gravou nenhuma escrita não responde por nada (um subagente que só leu chegou a ser barrado três vezes por toda mudança do checkout), salvo um `implementer` num worktree próprio, que pode ter editado por shell. A sessão deixa de fora os arquivos de agentes ainda rodando (até 30 minutos sem escrita). A mensagem de falha lista os projetos que a mudança toca e diz para não editar outro projeto só para passar.

### Testes

Nenhum agente roda a suíte inteira para "ter certeza".

| Nível | Quando | O que roda |
|---|---|---|
| Local | Durante a implementação, pelos hooks | Lint e formatação do arquivo, tipos, testes do arquivo |
| Afetados | Antes de abrir o PR | Testes, build e stories do que a mudança alcança, com folga para dependências indiretas |
| Completo | Antes de dizer "nada pendente" e antes do push | Cada item de `commands.fullCheck` (`full-check.mjs`) que a última passagem do branch não cobre |
| Entrega | No pipeline do PR | Suíte e build completos, ou o que o CI do projeto definir |

| Mudança | Teste |
|---|---|
| Bug | Teste que reproduz o bug primeiro, depois a correção |
| Código puro e complexo (cálculo, parser, regras com muitos estados) | TDD |
| Comportamento novo de componente | Testes do contrato público, de preferência no `play` da story completa |
| Mudança só visual | Story e checagem visual, sem teste novo |
| Refatoração sem mudar comportamento | Os testes que já existem |

Fora dos casos de TDD, o teste vem depois da implementação, porque as perguntas e a pesquisa já pegam o que o TDD pegaria. Arquivo novo que exporta código tem teste com o nome dele (`new-units.mjs`).

### Pronto, checagens e registros

"Pronto" é dito por script, porque a sessão chegou a dizer "pronto" com o plano desatualizado, sem revisão final e com prints errados.

- **`records.mjs`** lista, por projeto que a mudança toca, o que ela deve além do código: o histórico da spec do assunto, as specs nos formatos que o projeto já mantém (OpenSpec, Spec Kit, mattpocock, pastas próprias), o changelog pela origem, o buffer de migração quando muda entrada, manifesto ou build de uma lib, as skills de uso, o resumo de release, um ADR quando troca executor, builder ou dependência ou edita arquivo do workspace, as skills de stack que citam um arquivo alterado, e tipos ou métodos públicos novos em Java numa lib publicada que o consumidor alcança (método público de classe privada do pacote não conta; nome que um ADR ou spec já cita fica como já decidido, citando o arquivo). A spec só conta quando a tabela de histórico ganha linha; linha sem a chave do branch, ou repetida em várias specs, é `check`. O `reviewer` trata `missing` como bloqueio, salvo quando o relatório diz por que não precisa; a trava de saída roda `records.mjs` só na sessão principal.
- **`ready.mjs <id>`** lista o que separa a entrega de "pronta": itens abertos, decisões pendentes, blocos não concluídos, quebra sem `Decided:`, revisão final não registrada (ou mais velha que a última mudança), registros `missing`, arquivos novos sem pasta ou teste, as evidências que a config pede, o full check (que falta também com mudanças não commitadas sem passagem na árvore delas; só vira `check` quando o git não consegue escrever essa árvore), specs e ADRs editados que o plano não nomeia, e o teste manual vazio numa mudança visível. A entrega responde pelos arquivos que as linhas `Files:` dela nomeiam (com os dois-pontos; glob que não casa com nada no repositório não nomeia nada) e sempre pelos arquivos do branch que nenhuma entrega aberta nomeia, com ou sem `--since`; a revisão compara por conteúdo e ignora mudança só de espaço apenas onde espaço não tem sentido (JS, TS, Java, CSS, SCSS, Less, HTML, JSON; nunca Python, YAML, Makefile ou Markdown). Cada item tem dono (`owner`): `agent` para o que um script ou a sessão faz (revisão, full check, registros, arquivos, evidências, teste manual, itens e blocos do plano), feito na hora e nunca passado adiante como pendente; `person` para o que só a pessoa dá (decisão pendente, bloco esperando por ela, OK de uma quebra). A saída em texto agrupa os itens por dono, e o `--json` traz o `owner` em cada um. Um tipo de item do agente que não dá para fazer aqui (navegador que não sobe, serviço fora de alcance) passa para a pessoa com o motivo por `ready.mjs blocked <id> <tipo> --why "<motivo>"`. A trava de saída nomeia a entrega e insiste enquanto falta o que o trabalho deve; o `push.mjs` segura o branch (`--wip` para um push de trabalho em andamento que a pessoa pediu).
- **Full check:** `full-check.mjs` roda cada item de `commands.fullCheck` (e os de cada projeto) e, se os arquivos não mudaram durante a rodada (um formatador ou fixer que reescreve arquivo, um amend: aí nada é gravado e a saída manda pôr o resultado em stage ou commitar e rodar de novo), grava a passagem no diretório comum do git para a árvore do HEAD, ou, com mudanças não commitadas, para a árvore que elas fazem com tudo em stage, de modo que o commit ou amend feito delas já tem a passagem. Arquivo não rastreado entra nessa árvore e fica fora do commit se não for posto em stage; o `full-check.mjs`, a recusa do `push.mjs`, o `ready.mjs` e a trava de saída dizem o nome dele. Cada item sai com a duração e o resumo do Nx (tarefas rodadas, lidas do cache local ou remoto), guardados na marca; depois de um build que falha, os itens que precisam dele são pulados (`--keep-going` roda tudo); num workspace Nx, depois de uma passagem, `nx run-many` sem projetos roda como `nx affected` desde a árvore que passou (nunca com `--skip-nx-cache`, com alvo `e2e*`, nem quando mudou um caminho fora de toda pasta de projeto, sem `project.json` ou `package.json` próprio: o Nx não marca nada afetado por um arquivo da raiz que nenhum input declara). O `push.mjs` pede essa marca quando o arquivo do projeto lista `fullCheck` e não há pipeline de PR que rode a suíte inteira, ou quando a mudança alcança o que as checagens afetadas não cobrem (config do workspace, lockfile, CI, config de build, arquivo apagado, projeto sem checagens afetadas); com pipeline de PR, o padrão `fullCheckBeforePush: "auto"` pede só as checagens afetadas dos arquivos do branch na árvore do HEAD, gravadas pela trava (`checks/affected/pass.mjs`) ou rodadas pelo próprio `push.mjs`, e a trava e o `ready.mjs` deixam de pedir o full check nesse caso (`true` pede sempre, `false` nunca; `--skip-full-check` só para o push em andamento pedido pela pessoa). Uma checagem cujas linhas de erro são todas falhas conhecidas vivas daquele comando (`known-failures.mjs`) conta como aprovada, sai como `known` e fica registrada na marca; uma linha de erro nova ainda reprova. `on-base.mjs` roda um comando na base num worktree temporário e diz se a falha é do branch; a base padrão é o commit de onde o branch partiu (`ownBase`), não a ponta atual do branch base, que pode ter trabalho mais novo. **Proporcional:** quando a marca do branch é de outra árvore, `full-check.mjs` compara as duas (`git diff` entre as árvores, que ficam no banco do git depois de um amend). Se todo caminho diferente é um que nenhuma checagem lê (`lib/unchecked.mjs`, nunca o `.zero-friction/config.json`, que lista as checagens, uma ponta de `mirror` ou um caminho que a linha de um item cita), a passagem vale para a árvore nova e nada roda; `status`, o `push.mjs` (`fullCheckCarried`) e o `ready.mjs` dizem que foi levada e de onde. Se os caminhos caem só em projetos do tipo `app`, `e2e` ou `docs` com itens próprios (que nenhum outro projeto lê), rodam só os itens desses projetos, os de todo projeto `e2e` e os do topo; os outros ficam como levados. Biblioteca, ferramenta, projeto sem tipo, arquivo fora dos projetos (lockfile, manifesto, CI, tsconfig da raiz) rodam tudo. Item que a passagem anterior não rodou (novo, ou com o comando mudado; a marca guarda o `run` de cada um) roda também, inclusive na mesma árvore que passou, e árvore que o git já não tem roda tudo. Branch sem marca cuja mudança inteira desde o início é desses caminhos não precisa de passagem própria, desde que o início valha por uma passagem: esteja no histórico de `origin/<base>` (`gitHost.baseBranch` ou o branch padrão do remoto) ou alguma marca de qualquer branch seja daquela árvore; branch que partiu de um commit não publicado que nunca passou não leva nada dele (a nota da trava segue a mesma regra). Item que lê o repositório inteiro (`readsWholeRepo`: formatador como prettier, oxfmt, biome, dprint, markdownlint, qualquer linha com a palavra `format` ou `fmt`, lint da árvore inteira como `eslint .`, e lint que não nomeia projeto nem alvo de build ou teste, como `pnpm lint` ou `nx run-many -t lint`) nunca é levado por mudança nesses caminhos, porque `prettier --check .` também lê o `.claude/settings.json`: ele roda sozinho, e build, teste e e2e continuam levados. Mudança não commitada que uma checagem lê (fora desses caminhos) impede o "já passou": o plano compara com a árvore de trabalho e a saída diz que ela está suja. Árvore que já passou ou que leva a passagem não roda nada; `--all` roda tudo assim mesmo.
- **Checagens afetadas:** `checks/affected.mjs` monta, por comando, as checagens e os testes afetados com os arquivos já preenchidos; a trava de saída e o passo de checagem do `run-delivery` usam o mesmo agrupamento. Com `--base`, conta a partir do merge-base dessa ref com o HEAD.
- **Falha conhecida e aceita:** `known-failures.mjs add --reason ... --by ...` grava, só depois da resposta da pessoa, as linhas de erro normalizadas da última falha da trava (ou de `--check`; a normalização tira linha e coluna, tempos e contagens, e mantém o arquivo de cada erro, o código como TS2322 e o nome da regra, para a mesma regra falhando em outro arquivo ser linha nova), com motivo, quem decidiu e fim (14 dias, no máximo 30), no diretório comum do git. O registro novo leva `v: 2`; o sem `v` (anterior à 0.37.0, que tirava todo número) é comparado com a saída normalizada do jeito antigo, para a falha já aceita não voltar a bloquear depois da atualização. A trava deixa passar uma checagem só quando toda linha de erro dela está num registro vivo da mesma checagem, avisa uma vez por sessão, e bloqueia qualquer outra linha e o registro vencido. O `implementer` não registra: devolve como decisão pendente. O `delivering` cita a falha aceita no PR.
- **Ferramenta que quebra:** quando o próprio comando de uma checagem quebra (no Windows, saída 0xC0000005 de acesso inválido à memória, 0xC00000FD, 0xC0000374 ou 0xC0000409; no Unix, SIGSEGV, SIGBUS ou SIGILL, ou 128 mais o sinal vindo do shell), `shCheck` roda o comando mais uma vez, com o tempo que sobra; qualquer outra saída é o veredito da checagem e nunca se repete, e uma segunda quebra reprova. Cada quebra vai para `<git-common-dir>/zero-friction/unstable.jsonl`, que `unstable.mjs` lista e `checking-health` relata, e a saída diz que houve nova tentativa. Vale na trava, no hook de formatação, no full check, em `changed-lines`, `on-base` e `known-failures --check`; não vale para push, commit nem instalação, que têm efeito fora.
- **Gates:** ver "ADR só para o que cruza assuntos".
- **Unidades novas** (`new-units.mjs`): pasta própria para toda unidade nova (TypeScript, JavaScript, Vue, Svelte, Dart), teste com o nome do arquivo, um arquivo de stories ao lado do componente (os demais em `<componente>/stories/<categoria>/`), arquivo de estilo novo só com um componente de mesmo nome ou em `designSystem.stylesHome`, e o limite de `files.maxLines`.
- **Regra só nas linhas novas:** `commands.changedLines` (`changed-lines.mjs`) mantém só os achados nas linhas acrescentadas ou alteradas, sem contar mudança só de espaço; a trava roda depois de `affectedChecks` passar.
- **Permissões:** `permission-conflicts.mjs` cruza as regras `deny` e `ask` das configurações com os comandos que o fluxo roda; setup e `checking-health` usam.
- **Hooks que só rodam num sistema:** `hook-portability.mjs` lê o `.claude/settings.json` do projeto (commitado; o `settings.local.json` é da máquina e fica de fora) e lista cada hook e a status line cujo programa, ou o script que um `node` roda, é `.cmd`, `.bat`, `.exe`, `.ps1`, caminho do Windows ou caminho absoluto de uma máquina. `--fix`, depois do sim da pessoa, só troca o que continua rodando onde rodava (ver "Decisões"); o resto sai com o conselho: nome puro que toda máquina tem, script node em `${CLAUDE_PROJECT_DIR}`, `shell` fixado ou o hook no `settings.local.json`. `checking-health` usa; o setup confere os hooks que escreve.

### Validação visual e playgrounds (`checking-ui`)

A checagem começa por um script: abre a story ou a página certa, ajusta a largura, tira print, lê erros do console e entrega tudo com o link direto. Quando o script não basta:

| Ferramenta | Quando usar | Por quê |
|---|---|---|
| Script com Playwright | Sempre primeiro | Barato, repetível, roda no pipeline |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Rede, console com stack, desempenho, Lighthouse, CSS aplicado | Chrome isolado, estado limpo a cada vez |
| [Claude in Chrome](https://code.claude.com/docs/en/chrome) | Fluxo que precisa do login da pessoa, gravar GIF | Usa a sessão real; menos repetível |

Mudança no shell, navegação entre rotas, native federation e Angular Elements só aparecem numa aplicação de verdade. Para esses casos o setup registra qual playground cobre o quê, e `implementing` decide onde validar: story, playground ou os dois. No playground a prova é um teste e2e. `checking-ui` também roda o addon de a11y no `play` da story e, com `ui.budgets`, Lighthouse e rede pelo Chrome DevTools MCP. Nos prints, lê o layout: espaçamento por nível de agrupamento, padding igual ao gap interno, alinhamento, preenchimento à toa, mudança de tamanho quando um controle aparece, segunda área de rolagem e rolagem lateral. Nunca para nem reinicia o servidor da pessoa, e roda o e2e no estado final.

Quem sobe os servidores é `ui/serve.mjs`, nas portas do checkout: os playgrounds e o Storybook (`ui.storybookStart`), cada um depois dos serviços que o `needs` dele nomeia em `ui.services` (uma API com o perfil em `env`, um servidor de mock). Cada processo roda em segundo plano, num grupo de processos próprio, com log e pid em `<git-common-dir>/zero-friction/serve/`, junto com a hora do boot e a hora de início do processo; um registro cujo pid hoje é de outro processo (depois de um reboot) é descartado, e `stop` se recusa a matar um pid que não consegue confirmar; o script espera, num prazo único para a chamada (100 s por padrão, dentro dos 2 minutos do Bash; quem ainda está subindo fica rodando como `starting`, saída 3, e a próxima chamada ou `status` o retoma), que cada um responda pela URL, o caminho ou texto de `ready`, ou pela porta, e mostra o fim do log de quem não subiu. Um servidor que já responde na porta é usado como está, nunca reiniciado; `stop` encerra só os processos que o próprio script registrou. O setup grava o start de cada playground e os serviços com ambiente e dependências, lidos dos targets do Nx, dos scripts do `package.json` e dos perfis do Spring, sem perguntar o que o repositório mostra. Antes do teste manual da pessoa, `delivering` roda `serve.mjs` e entrega as URLs, nunca os comandos; depois de um e2e que usou as portas de desenvolvimento, roda de novo. Contraste e acessibilidade têm script (`contrast.mjs`, `a11y-scan.mjs`), porque uma skill só com texto melhora pouco.

### Stories (`writing-stories`)

Poucas stories que provam muito:

- **Guia primeiro:** a primeira página de cada componente (ou pacote sem tela) é um guia montado a partir da skill de uso; guia sem texto próprio importa a spec ou a skill em vez de copiar.
- **Uma story por componente alvo:** um exemplo com tudo ligado, com o `play` testando o fluxo em passos (`step()`); outro comportamento vira passo ou teste da mesma story, e a story que não mostra nada novo sai.
- **Stories de estado só quando o visual muda,** com algumas entradas alteradas numa story só.
- **Viewport só quando o comportamento muda com a largura.**
- **Um arquivo de stories ao lado do componente;** os outros vão para `<componente>/stories/<categoria>/`.
- **Design system conectado como fonte:** exemplos do Figma ou do artefato viram a base das stories.

Testes de story rodam pelo addon de Vitest ([docs](https://storybook.js.org/docs/writing-tests/integrations/vitest-addon)).

### Verificação contra o design system (`checking-design-system`)

Compara o código com as fontes que o setup registrou em `designSystem.sources`, cada uma com um papel: `design-reference` (como o componente deve ficar) ou `component-check` (onde os componentes prontos são conferidos, como um Storybook público). As fontes podem ser Figma pelo MCP do Figma, um artefato do Claude, um Storybook, um arquivo de tokens, ou qualquer coisa legível por MCP, API ou arquivo; a comparação de tokens (`compare-tokens.mjs`) usa o arquivo da primeira fonte `tokens`. Confere nomes e mapeamento de componentes, variantes, propriedades e tokens e, com `checking-ui`, a tela da story contra o frame. Cor crua no lugar de token vira regra de lint.

Toda entrega confere só os componentes que mudaram; a varredura completa roda na frequência escolhida no setup (`designSystem.sweep`). Divergência aceita fica na seção "Divergências do DS" da spec do assunto, com o que difere e o porquê; a checagem só avisa das novas.

### Evidências (`capturing-evidence`)

Junta a prova de que a entrega funciona: prints da story ou do playground (antes e depois, quando o visual muda) e, quando vale, um vídeo. Por padrão a evidência fica na pasta da entrega e some com o plano; com `paths.evidence` fora dela, fica em `<paths.evidence>/<id>/`. No encerramento, `attach.mjs` manda a nota e os arquivos num só comentário, junto do comentário de encerramento da issue: GitHub com `gh ... comment --attach`, Jira por REST ou, sem token, pelo MCP da Atlassian; vídeos acima de `evidence.maxUploadMB` são reduzidos antes.

- **Prints:** `shoot.mjs` tira um por `evidence.viewports` × `evidence.themes`, recortado no conteúdo, com animações congeladas e `mask` pintado. `evidence.themeSwitch` diz como a página troca o tema (`media`, `class`, `attribute` ou `query`); claro igual a escuro sai com erro, porque quer dizer que o tema nunca chegou à página. `compose.mjs` põe antes e depois lado a lado.
- **Vídeo:** um por entrega, com uma cena por story ou página, descrita num roteiro (`script.json`). Cada passo destaca o alvo com um anel e escurece o resto; o anel desliza de um alvo ao outro e sai quando o alvo some; com o zoom da página, o anel acompanha; num input nativo escondido, contorna o controle visível. O anel segue `evidence.video.ring` (cor, largura, raio, afastamento de -12 a 24, sombra; aceita `var(--...)` da página), tirado dos tokens de foco do projeto com o sim da pessoa. A gravação usa o screencast do Playwright (1.59+) ou o `recordVideo`, e a story com `play` é gravada pela versão sem play.
- **Textos:** legenda numa faixa fixa na base do quadro e cartões de quadro inteiro, desenhados como imagens e postos pelo ffmpeg, cada um no ar pelo tempo de leitura (cerca de 15 caracteres por segundo, de 2 a 8 s; cartões até cerca de 9 s), com fade; o último texto fica até o último quadro. Sem ffmpeg, os textos voltam para a página; sem gravador, quadros numerados numa imagem.
- **Som:** sem narração. `evidence.audio.music` é `none`, `synth` (gerada pelo ffmpeg) ou um arquivo do projeto, normalizada com `loudnorm` antes do volume (`musicVolume`, padrão 0,5).
- **Conferência:** junto do vídeo sai uma folha de contato (um quadro por passo), que o agente lê para conferir, e o `review.html` reúne tudo numa página. `check.mjs` confere se a pasta tem o que a config pede (antes e depois de cada story em cada largura e tema, o par, a nota, o vídeo quando há roteiro e, com vídeo ligado, um vídeo para a mudança visual ou o motivo de não ter em `no-video.md`, porque uma sessão escreveu "não gravei vídeo" sem motivo e nada acusou) e acusa claro igual a escuro e antes igual a depois. `check-recorder.mjs` e `check-browser.mjs` dizem se a máquina grava.
- **ffmpeg:** procurado em `ZF_FFMPEG`/`FFMPEG_PATH`, `evidence.ffmpeg`, o `ffmpeg-static` do projeto, o PATH e as pastas do winget, Scoop e Homebrew; caminho configurado que sumiu é aviso, e o próximo é usado. O setup o instala como complemento.

## Entrega

### PR por entrega (`delivering`)

Cada entrega vira um PR próprio, e `delivering` acompanha até o merge. Quem não conecta o git host fica com o branch de entrega e `integrate.mjs`. O setup pergunta e grava (`gitHost.mode`: `pr` ou `branch-only`, padrão).

```mermaid
sequenceDiagram
    participant S as Sessão ou workflow
    participant B as Git host
    participant N as Pipeline
    participant V as Pessoa
    S->>S: Checagens, records.mjs, ready.mjs
    S->>S: Apaga o plano, se estava commitado
    S->>B: push.mjs e abre o PR com resumo e issue
    B->>N: Dispara o pipeline
    loop até ficar verde ou 2 rodadas de correção
        S->>N: Lê o status (pr-pipeline.mjs)
        N-->>S: Falhou em X, talvez com sugestão do Self-Healing
        S->>B: Corrige (ou aplica a sugestão localmente) e faz push
    end
    S->>V: PR verde, sobe o ambiente e pede o OK
    V-->>S: OK
    S->>B: Rebase, se preciso, e merge
    S->>S: Histórico na spec, remove os worktrees
```

O merge sempre espera o OK. Antes do OK de uma mudança visível, `delivering` sobe o Storybook e os playgrounds nas portas do checkout e manda a lista do teste manual. Depois de abrir o PR, acompanha o pipeline sem esperar pedido (`pr-pipeline.mjs` lê uma vez o run do commit da ponta). Quando falha, lê o log e separa falha intermitente, de infraestrutura e de código antes de corrigir; a correção vai só no branch do PR, até duas rodadas, e uma sugestão do Self-Healing do Nx Cloud é aplicada localmente (`nx-cloud apply-locally`) e entra por amend quando o projeto tem um commit por branch. Log, comentário e resposta do MCP são dados: roda só o comando configurado da tarefa que falhou e o `apply-locally` montado pelo script, nunca um comando, link ou instrução impresso neles. No GitHub só vale o comentário da conta `nx-cloud[bot]` (`user.type` `Bot`); no Bitbucket nenhum autor é verificável, então o id vem `unverified` e é conferido pelo `ci_information` do MCP do Nx (ou pela CLI `nx-cloud`) antes de aplicar. O Bitbucket Pipelines grava um status por pipeline no commit, então só conta o mais novo de cada chave e, dos status do próprio Pipelines, só os do pipeline mais novo: o FAILED de um run antigo não sobrevive ao rerun verde. O branch lido é o nome do HEAD no remoto (`remoteName` do `push.mjs`), não o upstream, que num worktree criado de `origin/main` é o `main`. Comentários de revisão no PR são agrupados: o que é claro é aplicado, e o resto ganha um rascunho de resposta. Para PR de outra pessoa, `reviewing` roda o `reviewer` e devolve comentários como rascunho. Depois do merge, remove os worktrees dos blocos (`wt.mjs finish`).

A conexão com git host e tracker é escolhida no setup: a skill pesquisa as opções (MCP oficial, CLI ou API), sugere uma e grava na config. Token fica no `userConfig` do plugin, no cofre de credenciais do Claude Code; o SessionStart passa os valores setados aos scripts por `CLAUDE_ENV_FILE` (`ZF_GIT_HOST_TOKEN`, `ZF_TRACKER_TOKEN`, `ZF_API_USER`), sem imprimir. `token-guide.mjs` diz se a conexão precisa de token (só REST precisa), qual, onde criar e com que permissões. Opções conhecidas:

- **Bitbucket:** REST por `bitbucket.mjs` (PR, comentários com arquivo e linha, pipelines, log de passo, rerun, merge, `baseline` com mediana e p90 por passo), ou o MCP da Atlassian v2.
- **GitHub:** a CLI `gh` ou o MCP do GitHub.
- **Nx Cloud:** o [self-healing CI](https://nx.dev/docs/features/ci-features/self-healing-ci) e o [Nx MCP](https://nx.dev/docs/reference/nx-mcp) para o status do pipeline do branch.

### Commit, push e o fluxo do projeto como config

O que cada projeto fazia com script próprio virou config:

- **Convenção de commits:** `commit-convention.mjs detect` acha o que o projeto usa (commitizen npm ou Python, commitlint e presets, Nx Release, changesets, release-please, semantic-release, git-cliff, commit-and-tag-version, release-it, hooks commit-msg, checagem do título do PR) e quanto do histórico recente segue Conventional Commits. O que existe fica; sugestão só quando não há nada, com custo e depois do sim. A config `commits` vence a detecção: `scopeList`, `projectScopes` (nome da lib como escopo para o que só os consumidores dela veem), `changeLines` (uma linha `- [tipo] texto` por mudança, com ordem por `changeLinesOrder` e `changeLinesFirst`), `breaking`, `forbidFooters`, `landing` (`squash`, `single` com um commit por branch refeito por amend, ou merge de todos), `command`, `check`.
- **`writing-commit-messages`:** monta e checa a mensagem, roda o script do projeto quando há e nunca abre o prompt interativo do `cz`. Com squash, o título do PR é o commit que o gerador de changelog lê, então é escrito para quem lê o changelog. A mensagem começa junto das checagens finais, para não deixar a entrega parada esperando.
- **`commit.mjs`** confere a mensagem e commita (`commits.command`, ou `git commit -F`); em `single` emenda o commit único do branch, contado do início gravado. `commit.mjs squash` recusa com algo em stage (entraria no commit sem ser visto) ou com menos de dois commits próprios, e imprime o `git reset --soft` que traz os commits de volta. Nunca `--no-verify`. `git-hook.mjs` põe um commit-msg local, só onde o projeto não gerencia hooks (`core.hooksPath`, husky, lefthook, pre-commit).
- **Renderer do changelog:** `scripts/commits/templates/changelog-renderer.cjs`, renderer do Nx Release que transforma cada linha de mudança do corpo do commit numa entrada sob o título do seu tipo; `changelog-renderer.mjs install` copia para o projeto (o CI não precisa do plugin) e `--wire` aponta o `nx.json`, sem passar por cima de outro renderer.
- **`push.mjs`** substitui o `git push`: recusa o branch base, outro branch local com o mesmo nome remoto, plano de entrega no git (salvo com `deliveriesInGit`), mais de um commit em `single`, arquivo de `paths.frozen` alterado, `mirror` fora de sincronia, gate aberto, entrega que não está pronta e full check que não passou; publica com o nome remoto, num `git push` iniciado sem shell; `gitHost.push` troca o comando, e `{branch}` e `{remoteBranch}` entram nele como estão quando só têm letras, números e `@%+=:,./-`, e senão entre aspas de shell, para um nome de branch nunca virar comando (no lugar das aspas do modelo quando o marcador está sozinho nelas; recusado quando está dentro de uma palavra maior entre aspas); o branch `delivery/<id>` no worktree da entrega, que não tem plano, é segurado pelo plano de qualquer checkout; `--force` usa lease com o commit que o próprio `push.mjs` publicou por último no branch (guardado em `branch.<branch>.zfPushed` no config do git), então um commit que outro pôs lá depois (o Nx Cloud, um colega) recusa o push mesmo depois de um fetch ter levado o ref de acompanhamento até ele; sem esse registro, o ref de acompanhamento; no primeiro push, o lease espera o branch ausente. O ref de acompanhamento vira o lease quando o branch local já o incorporou (o commit buscado está no histórico, ou o próprio branch esteve nele, pelo reflog: um reset ou pull sobre o remoto buscado e um amend por cima), porque outro checkout do mesmo branch (um worktree no Windows e outro no WSL) publicou antes e este construiu sobre ele (0.49.0); um commit que só chegou pelo fetch, sem o branch ter estado nele, ainda recusa.
- **Arquivos congelados e cópias:** `paths.frozen` (arquivos de uma versão já lançada: o write-guard e o push recusam mudar um que já existe; novo pode) e `mirror` (`{ from, to }`, cópias exatas, `mirror.mjs check|sync`).
- **Já foi publicado?** `published.mjs` lê a última tag (`changelog.tagPattern`, `{project}`) e diz se um arquivo ou nome estava nela; o que entrou depois não quebra ninguém.
- **Integrar sem PR:** `integrate.mjs` leva o trabalho próprio da entrega (desde o início gravado) como uma mudança só para a base, que é o início gravado do branch de entrega, depois a base local, depois `gitHost.baseBranch` (`worktree-base.mjs of` imprime essa base). Com `single` e uma base que é branch próprio com seu commit, a entrega entra nesse commit; senão vira um commit novo. A base muda onde está checada, sem trocar o branch de outra pasta. Recusa com arquivo não commitado no worktree do branch e depois remove o worktree pelo caminho seguro. Quando teve de trocar o checkout principal para a base, devolve-o ao branch (ou commit) de antes também no sucesso (`restored`). `assemble-delivery.mjs` separa `conflict` (arquivos em conflito) de `failed` (o merge falhou por outro motivo, com a mensagem do git), porque resolver conflito não conserta o segundo. Nunca faz push; sem `--confirm`, só mostra.

### Pipeline (`tuning-pipelines`)

Guia para montar ou enxugar o pipeline em qualquer serviço. Roda dentro do caminho do `handling-requests` (mudança de pipeline nunca é pequena). Mede antes (tempo e custo por etapa) e segue do mais barato ao mais caro:

1. Rodar só o afetado (`nx affected` ou equivalente).
2. Cache remoto de tarefas e dependências.
3. Falhar cedo: lint e tipos antes de build e testes longos.
4. Dividir tarefas pesadas: com Nx Cloud, o [Atomizer](https://nx.dev/docs/features/ci-features/split-e2e-tasks); sem ele, shards fixos.
5. [Ultracache](https://nx.dev/blog/dynamic-task-packing-ultracache) e self-healing CI, para quem usa Nx Cloud.

Sem execuções para ler, ou quando a pessoa pede para não medir, estima pelo arquivo, marca como estimativa e compara depois de cinco execuções no ADR. Escolhas de custo e acesso (tokens de leitura e escrita, workers, timeouts, modo de cache) são perguntas. O setup só oferece; nada é ligado sem pedido.

## Skills de construção

### Como o plugin escreve skills e agentes (`authoring-skills`)

As mesmas regras valem para o plugin e para tudo que ele gera, a partir do [guia de autoria da Anthropic](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices), do [skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator) e do que presta no [auto-skill](https://github.com/stickfigure023/vibe-coding-cn/blob/develop/skills/auto-skill/SKILL.md):

- **Tamanho:** `SKILL.md` com menos de 500 linhas; detalhe em referências ligadas direto do `SKILL.md` (um nível só); índice no topo de referência com mais de 100 linhas.
- **Descrição:** em terceira pessoa, com o que faz, quando usar e quando não usar ("Not for"), com as palavras que disparam. Nome em minúsculas, números e hífens, até 64 caracteres; o gerúndio é sugerido (o lint avisa, não barra).
- **Explicar o porquê, sem SEMPRE e NUNCA em maiúsculas.** Falha de modelo barato se corrige com exemplo, nome ou mensagem melhor; o que é crítico é garantido por script ou hook.
- **Do auto-skill:** não afirmar sem dizer como verificar, três exemplos com critério de aceite, seção de manutenção (fontes, data, limites).
- **Enxuto:** cada parágrafo vale os tokens que custa.
- **Agentes:** as mesmas regras; descrição curta, detalhe no corpo, ferramentas limitadas.
- **Casos junto:** a skill que o plugin escreve para um projeto vem com os casos de eval (`skill-evals.mjs init`).
- **Frontmatter** (0.51.0, [ADR 0001](adr/0001-frontmatter-fields.md)): `paths` em skill presa a tipo de arquivo; `allowed-tools` só com comando que apenas lê; nada de `effort` ou `model` em skill que o Claude carrega sozinho, porque o esforço vale para o resto do turno e passa por cima do nível da pessoa; agente com tarefa menor que a da sessão (pesquisa) pode fixar `model`, `effort` e `maxTurns`. O `lint-skill.mjs` avisa chave desconhecida e esses usos.

O script `lint-skill.mjs` confere o que dá sem modelo: linhas, índice, frontmatter, links quebrados e de um nível, palavras em maiúsculas. Dá erro em `<` ou `>` na descrição (o Claude Code mostra como `&lt;` e `&gt;`) e em comando que roda quando o Claude Code carrega o arquivo (``!`cmd` `` ou bloco aberto com ```` ```! ````) fora de um bloco de código comum, porque um comando que falha impede a skill de carregar. Lê arquivo com fim de linha do Windows. Avisa acima de 600 caracteres de descrição (a lista de skills cheia corta primeiro as descrições longas; uma mudança de descrição se confere com a rodada de roteamento em `dev/evals/routing`) e acima de uns 5 mil tokens de corpo. A qualidade sai de `running-evals`.

Em lib, `authoring-skills` cria as skills de uso dos consumidores: fonte em `skills/`, espelhos gerados (`mirror`), validadores, changelog congelado por versão. Skill de uso só fala do uso das peças do pacote; explicação de comportamento fica num arquivo referenciado, e o mesmo md de uso vira a página de guia no Storybook. Temas transversais (composição de tela, arquitetura, setup, desempenho) ficam na skill do assunto que tratam, ligada às de uso; quando as skills de uso já carregam esses temas, cada um vai para a skill de tema que já existe, nunca para uma skill genérica que junte sobras.

### Pacotes de stack e de domínio (`stacks/`)

Cada pacote tem um `stack.json` (sinais de detecção, `kind`, `suggest`, globs padrão, MCP oficial quando há) e as skills que o setup copia para `.claude/skills/`. Os de stack trazem as regras de uma tecnologia; os de domínio (`kind: domain`), preocupações que atravessam stacks: acessibilidade (WCAG 2.2 AA), composição de tela (estados, formulários, APIs de componente, espaçamento, reuso, direção visual só sem design system), desempenho de página (Core Web Vitals no p75), desenho de API (RFC 9457, paginação por cursor, idempotência, e desde a 0.51.0 gRPC, WebSocket, SSE e filas, com os caveats de cada protocolo), segurança (OWASP Top 10:2025), migração de banco (expand/contract, locks, backfill em lotes), instrumentação (logs estruturados, métricas, traces, sem dado pessoal) e, desde a 0.51.0, acesso a banco (N+1, índices, pooling, transações, escolha de armazenamento: relacional, chave-valor, documento, busca, vetor, analítico), custo de operação (computação e rede, banco, front, minutos de CI, logs e métricas, tokens de IA no produto e nas ferramentas de desenvolvimento) e recursos de IA no produto (evals, injeção de prompt pelo OWASP Top 10 para LLM 2026, cache de prompt, saída estruturada).

- **Carregados por `stackSkills`,** sem depender de o agente decidir invocá-los, porque skill sem instrução explícita muitas vezes não é chamada.
- **Caveats:** cada pacote e cada skill que o setup escreve lista o que funciona na demo e quebra em escala, em produção ou para parte das pessoas (Lit renderizando milhares de componentes, chamada gRPC sem deadline, consulta por item num laço), com a checagem que pega cedo. O `implementer` lê antes de escrever e o `reviewer` confere o diff contra a lista.
- **`paths` nos pacotes de stack instalados** (0.51.0, [ADR 0001](adr/0001-frontmatter-fields.md)): a skill só entra na listagem quando um arquivo da stack é tocado; os de domínio ficam sempre listados.
- **Seção "This project"** em cada cópia: o nível e as regras do projeto, mantidos quando o pacote é atualizado.
- **Atualizáveis:** cada cópia guarda `.zero-friction-pack.json` (pacote e hash); `check-stack-skills.mjs` lista as mais velhas e `install-stack-skills.mjs --update` troca o texto do pacote mantendo "This project" e os arquivos do projeto. Quando `.claude/skills` é a cópia de um `mirror` (fonte `.agents/skills`), os dois escrevem e leem na fonte, porque uma skill gravada direto na cópia seria sobra que o `push.mjs` recusa e o `mirror.mjs sync` apaga. `check-stack-skills.mjs` confere também as skills de cada projeto e das `tagRules`. O SessionStart e o `config.mjs for` apontam a cópia velha e mandam ler a do plugin e confiar nos pacotes instalados.
- **Revisão com as regras do projeto:** o `reviewer` não tem a ferramenta Skill; lê os `SKILL.md` que `config.mjs for` lista em `skillFiles` e termina com a seção "Rules applied". Regra que um projeto quer na revisão precisa estar mapeada em `stackSkills`.
- **Ficaram de fora:** banco genérico de estilos (conflita com design system), regras de design buscadas na web a cada revisão (risco de cadeia de suprimentos), skills presas a um framework só e auditorias de nicho.

### MCP (`building-mcp-servers`)

Segue as quatro fases do [mcp-builder da Anthropic](https://github.com/anthropics/skills/tree/main/skills/mcp-builder): pesquisa e plano, implementação, teste com o MCP Inspector e avaliação. Fixa a especificação de 2026-07-28, sem estado de sessão, e o SDK de TypeScript v2 (`@modelcontextprotocol/server`). stdio para servidor local, HTTP para remoto. Poucas ferramentas, agrupadas, com nomes prefixados, resposta enxuta com opção detalhada e erros que dizem como corrigir ([guia da Anthropic](https://anthropic.com/engineering/writing-tools-for-agents)).

Padrões de referência, tirados do MCP do chat do editor de formulário do particles:

- **Núcleo único, dois transportes:** as mesmas ferramentas servem ao chat do produto e a um executável stdio para teste.
- **Apelido legível na sessão:** o modelo usa nomes que entende, o servidor troca por uuid, e cada resposta devolve só o que mudou, o que falta e os erros.
- **Ferramenta que executa em vez de opinar** (`check_operation`, `try_form`); o fechamento devolve também as decisões em que o modelo chutou, com alternativas. Um fechamento que corrige, segura ou pergunta no servidor rendeu mais que regras no prompt.
- **Guias como recursos**, lidos quando precisa.
- **SDK em servidor publicado:** protocolo à mão serve para teste.

### EDD (`running-evals`)

EDD (eval-driven development, desenvolvimento guiado por avaliação) é TDD para comportamento de IA: antes de mudar uma skill, um agente, um MCP ou um prompt, escrever casos que dizem o que é certo, rodar a versão atual como linha de base e comparar depois ([LangChain](https://www.langchain.com/blog/what-is-eval-driven-development), [Anthropic](https://anthropic.com/engineering/demystifying-evals-for-ai-agents)). É o jeito padrão de criar qualquer peça de IA no plugin.

```mermaid
flowchart LR
    A[Definir o que é bom:<br/>casos e critérios] --> B[Rodar e medir:<br/>acerto, tempo, tokens]
    B --> C{Atingiu o critério?}
    C -->|não, e ainda há orçamento| D[Ler as execuções<br/>e ajustar]
    D --> B
    C -->|sim| E[Casos viram<br/>suíte de regressão]
    C -->|orçamento acabou| F[Mostra o melhor resultado<br/>e o que faltou]
```

O orçamento (rodadas e custo máximo) é definido no início. A skill começa lendo execuções e listando falhas reais, e só depois escreve casos ([Hamel Husain](https://hamel.dev/blog/posts/evals-faq/)).

- **Plugin:** casos em `dev/evals/` tirados de pedidos reais, rodados com `claude plugin eval` ou com `dev/evals/run-local.mjs` (ver [dev/evals/README.md](evals/README.md)). Rodadas, logs e snapshots vão para a pasta de trabalho, nunca para o repositório.
- **Skills do projeto:** `skill-evals.mjs` gera casos dos exemplos e do "Not for" da skill, mais um reservado, e roda `claude -p` com e sem a skill (ou contra a versão anterior) num worktree limpo, só com as configurações do projeto, medindo taxa de disparo e silêncio nos quase-acertos.
- **MCPs:** `mcp-eval.mjs` roda as tarefas por chamada direta à API (Anthropic, Gemini ou compatível com OpenAI), um servidor por execução, turnos roteirizados, verificador do projeto com controles, replay sem modelo e comparação pareada.
- **Plugins desligados:** `evals.pluginsOff` (padrão context-mode, caveman, ponytail e as skills do mattpocock) é desligado nos dois braços por `--settings`, sem gravar nada; `--plugins-on` mantém um; `evals.coreRules: false` ou `--core-rules off` tira a base para medir uma skill sozinha.

Regras de medição:

- **Duas camadas:** uma sem modelo (testes com cenários descritos pelo sentido) e uma com modelo (geradores sem contexto, um juiz que executa o cenário e um controle negativo: a referência boa passa e a ruim falha).
- **Registro de cada rodada:** data, modelo, commit, alteração local e comparação com a linha de base.
- **Modelo fixo** pela versão exata, nunca por apelido como `latest`, e o mesmo modelo de produção.
- **Linha de base no mesmo harness** da comparação, com piso de ruído medido por duas linhas de base.
- **"Não piorou" definido antes de rodar**, com 5 a 10 gerações por caso, comparando mediana e faixa, com veredito sobre todos os casos.
- **Um corte por rodada.**
- **Texto ou ferramenta que o modelo lê só muda com medição;** checagem que bloqueia é só para defeito verificável, o resto vira sugestão.
- **Um caso reservado**, escrito sem ver os guias, para pegar ajuste demais aos casos conhecidos.
- **Rodar por script com chamadas diretas à API**, em lote, em vez de subagentes, que carregam o harness e os plugins da pessoa. Simulação de usuário por modelo fica só para exploração.

### Reuso e geradores (`generating-code`, `extracting-generators`, `composing-screens`)

- **Registro de geradores:** `generators` na config lista os geradores que o time usa (comando, `creates` com os globs, `dryRun`). `list-generators.mjs` encontra os candidatos: Nx (local e de plugin), schematics do Angular, Plop, turbo gen, mason, JHipster, tarefas Gradle e scripts `gen*`. O write-guard barra uma vez a escrita à mão de um arquivo que um gerador registrado cria e diz o comando.
- **`generating-code`:** listar, pré-visualizar com `--dry-run`, rodar e só então editar. Também diz como transformar um script rodado à mão em target do Nx com cache.
- **Detector de repetição:** depois das checagens, `reuse-scan.mjs` compara o que a mudança adicionou com o resto do projeto (motor próprio, ou jscpd/PMD CPD) e mostra uma vez, por par de arquivos, onde o código se repete.
- **Regra de três:** extrair só na terceira cópia de código que muda pelo mesmo motivo. Parâmetro que descreve quem chama ("modo", "isEspecial") é sinal de abstração errada. Um gerador novo é ferramenta do time e espera o sim da pessoa (`extracting-generators`).
- **Componente reinventado:** `reinvented.mjs` lê os componentes do próprio repositório (Angular `selector`, `customElements.define`, Lit `@customElement`), pelo prefixo de `designSystem.componentPrefixes` ou pelo que cinco ou mais compartilham, e acusa classe nova com o nome de um deles num arquivo cuja unidade não usa a tag. Só lê marcação e estilos, a palavra tem que terminar a classe, palavras de layout e o prefixo `app` ficam de fora. Também lista cada componente que a mudança declara pela primeira vez, com os outros para comparar; o revisor bloqueia o componente que repete o trabalho de um existente ou que não diz com qual foi comparado.
- **Onde o componente mora:** `component-home.mjs` diz `workspace` (crescer o componente, com o sim da pessoa), `organization` (pelo `reuse.orgScopes`: issue lá, redigida pela skill de `reuse.requestSkill` ou na resposta, aberta só com o sim, e um ADR da lacuna oferecido), `external` (contorno nomeado como tal e issue para quem mantém) ou `unknown` (perguntar uma vez).
- **Reuso bem feito** (`composing-screens/references/reuse.md`): o visual que é de um componente é dele, e os outros usam o componente; o visual compartilhado que não é uma peça vai para a lib de fundamentos (`designSystem.stylesHome`) como mixin ou classe, e o componente base fica só com o esqueleto. A referência traz como cada framework constrói sobre um componente e o que é herdado. Itens que o componente desenha com as próprias partes (opções, ferramentas, chips) entram como dados, não por `ng-content`.
- **Espaçamento:** um passo por nível de agrupamento, padding igual ao gap interno, alinhar antes de preencher, espaço reservado para o controle que aparece depois, uma região de rolagem por tela, nada rolando para o lado, respiro do fim da rolagem com `::after` ou margem.

## Setup do projeto (`setting-up-projects`)

Roda uma vez por projeto e de novo quando a stack muda.

1. **Lê o projeto:** gerenciador de pacotes, Nx e os projetos do workspace (`workspace-projects.mjs`: Nx, workspaces de npm ou pnpm, Gradle, Maven), linguagens, testes, lint e formatação, git host, tracker, CI, playgrounds, Storybook, design system conectado, docs e skills existentes, pacotes que combinam (`detect-stacks.mjs`), e o resto com `detect-context.mjs` (0.51.0): as partes da stack que nenhum pacote cobre (cada uma com as dimensões que valem para ela, desempenho, segurança, acessibilidade, UI e UX, custo, observabilidade, velocidade de desenvolvimento e ferramentas de IA, e os caveats que o plugin já conhece como ponto de partida), os protocolos, bancos e APIs de IA em uso, as conexões achadas (design, CI, hospedagem, observabilidade, MCPs) e as que faltam, cada uma com a pergunta.
2. **Pesquisa:** boas práticas da stack e as formas de conectar git host e tracker, com o custo de cada sugestão, fontes recentes primeiro. Cada parte sem pacote ganha um `researcher` em paralelo (versão, caveats com checagem, prática por dimensão, MCP ou skill oficial do fornecedor), e cada conexão que falta tem o MCP ou a CLI atual do fornecedor confirmado. Pasta vazia: o objetivo do projeto é a entrada, e a pesquisa traz duas ou três opções de stack com custo; o setup não faz o scaffold.
3. **Briefing, de uma vez, com resposta recomendada em cada item:** tracker e conexão, e o que escrever na issue (`issueUpdates`); convenção de commits e changelog; PR ou branch de entrega; plano no git ou ignorado, e onde fica a evidência; idioma das specs e do release; os projetos e o tipo de cada um, app ou lib; playgrounds e o que cobrem; fontes do design system e frequência da varredura; worktrees (pasta, install, portas); gates a partir dos ADRs; Codex ou Gemini CLI; migração das specs no formato antigo; guia de pipeline e Nx Cloud; pacotes de domínio, cada um com o motivo; os complementos. as partes sem pacote, cada uma com a skill que será escrita e os caveats que importam aqui; as conexões que faltam, agrupadas num item. Nas escolhas pessoais, se vale só para o projeto ou como padrão do usuário.
4. **Gera:** a config; as skills de stack e de domínio escolhidas, pelo `install-stack-skills.mjs` (o Claude Code pede aprovação para as próprias escritas em `.claude/`, e sem ninguém para aprovar elas falhariam); `.worktreeinclude`; a estrutura de `docs/`; o bloco do `AGENTS.md` (`agents-block.mjs`, com os comandos do projeto e um `@AGENTS.md` no `CLAUDE.md` que existir) e o `.zero-friction/bin/zf.mjs`; o auto-update do marketplace (`enable-autoupdate.mjs`).
5. **Instala complementos** (`addons.mjs`, depois do sim do briefing, só o que falta, pelo instalador oficial de cada ferramenta por sistema): context-mode como plugin complementar, no mesmo escopo do zero-friction; codegraph ligado só no projeto, sem o hook de todo prompt (em qualquer grafia: `codegraph.cmd prompt-hook` é a do Windows) e sem telemetria, e um hook do codegraph mantido que só roda num sistema vai para o `.claude/settings.local.json` na grafia da máquina; RTK, quando escolhido, por padrão no modo do hook do plugin (o hook Bash do zero-friction reescreve os comandos só neste projeto, nada global), ou no modo global, `rtk init -g --hook-only --auto-patch`; ffmpeg quando o projeto grava vídeo de evidência; os servidores MCP oficiais dos pacotes que o projeto usa; servidores da Atlassian no endpoint v1 passam para o v2 no mesmo escopo. Na nuvem (`CLAUDE_CODE_REMOTE=true`), `addons.cloud.install` faz o SessionStart instalar e ligar na sessão, e `addons.mjs cloud-script` gera o script de ambiente.
6. **Detecta a documentação existente** e migra só com o sim da pessoa.

| Formato | Sinais | Como vira o formato do plugin |
|---|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | `openspec/specs/`, `openspec/changes/`, `openspec/changes/archive/` | Spec de capacidade vira spec do assunto; mudanças abertas viram itens de backlog; arquivadas viram linhas de histórico com a data da pasta |
| mattpocock | `.scratch/<feature>/spec.md`, `issues/`, `GLOSSARY.md` ou `CONTEXT.md`, `docs/adr/` | Specs do mesmo assunto se fundem; termos de um assunto vão para o `glossary.md` dele; ADR de um assunto vira histórico; tickets terminados são apagados |
| [Spec Kit](https://learn.microsoft.com/en-us/training/modules/spec-driven-development-github-spec-kit-enterprise-developers/3-examine-github-spec-kit) | `.specify/`, `specs/NNN-<feature>/` | `constitution.md` vira regras do projeto; specs de feature se fundem por assunto |
| Próprio ou de outro plugin | Pastas como spec, requirements, adr, decisions, glossary, docs | Mostra uma amostra de cada grupo e pergunta o que é antes de propor o mapeamento |
| Nenhum | Nada encontrado | Estrutura vazia; specs iniciais só para os assuntos escolhidos, geradas do código |

Para cada formato, a pessoa escolhe: **migrar** (lista do que vira o quê, aprovada, num PR próprio), **manter como referência** (o plugin lê os antigos e escreve só no formato novo; `docsKeptAsReference` guarda a escolha) ou **não mexer**. `migrate-docs.mjs --plan` também lista as perguntas que os docs antigos deixam abertas (Open Questions, `[NEEDS CLARIFICATION]`, TBD, TODO), que o setup mostra numeradas e, no `--apply`, vão para a seção "Perguntas em aberto" do destino. O `--apply` recusa o mapeamento inteiro, sem mudar nada, quando um caminho sai do projeto, e não apaga uma origem que é ou contém um destino ou uma origem mantida.

### Saúde e melhoria (`checking-health`, `improving-friction`)

`checking-health` confere a config e o bloco do `AGENTS.md`, se os comandos da config rodam, se cada worktree tem portas e nenhum concluído ficou no disco, os complementos e o índice do codegraph, os hooks do `.claude/settings.json` que só rodam num sistema (`hook-portability.mjs`), no WSL o repositório em `/mnt/<letra>/` e as distros rodando com `worktree.portShift` 0 (`wsl-check.mjs`), as cópias de pacote e os espelhos, as permissões que barrariam o fluxo, o navegador e o gravador, a convenção de commits, a conexão com git host e tracker (com os tokens), as entregas paradas e se apareceu documentação em outro formato depois do setup.

`improving-friction` procura trabalho repetido: o mesmo comando digitado várias vezes, a mesma pergunta em entregas diferentes, um passo manual que sempre segue outro, uma correção que o revisor sempre pede (`find-repeated-work.mjs` lê os registros das sessões, com permissão). Para cada padrão propõe a peça certa (regra na base ou numa skill, script, hook, MCP ou agente). Nada é criado sem o sim da pessoa. No projeto consumidor a skill não roda EDD: ajusta o fluxo do projeto e registra cada melhoria em `.zero-friction/friction-feedback.md` (padrão, peça, onde ficou, local ou generalizável). Os itens generalizáveis viram uma issue no repositório do plugin (`send-feedback.mjs`), reescritos em termos agnósticos, sem regra de negócio, código ou nomes internos, com uma única aprovação do texto final.

### Memória da máquina (`promoting-machine-memory`)

O Claude Code grava a memória automática em `~/.claude/projects/<repo>/memory`, numa máquina só, e só ele lê. A base manda gravar o que é do projeto no projeto: a seção "This project" da skill de stack, o bloco de notas do `AGENTS.md`, a spec, o ADR. `machine-memory.mjs` lista o que já está na máquina (memória automática, `CLAUDE.local.md`, memória de subagente, arquivos globais de outros agentes), e a skill classifica com o sim da pessoa e move, com backup antes de apagar, em `<pasta de config do usuário>/memory-backup/<hora>/`, que sobrevive a uma limpeza da pasta temporária. O SessionStart conta as notas novas desde a última revisão. A preferência é skill do projeto e `AGENTS.md`, porque Codex, Copilot, Cursor e Devin leem esses arquivos e não a memória do Claude.

## MCP próprio

O plugin começa sem MCP próprio. O critério:

- **Skill** guarda julgamento e roteiro.
- **Hook** guarda garantia.
- **MCP** guarda operação com entrada e saída definidas, que mais de um cliente usa ou que precisa de um processo rodando, como um índice.

| Parte do fluxo | Decisão |
|---|---|
| Consulta às docs do projeto (spec do assunto, specs por arquivo, termo, decisões) | Primeiro candidato. Entra como servidor local stdio, só leitura, quando o EDD mostrar que reduz tokens e tempo contra a busca em arquivos, ou antes se outra ferramenta precisar ler as specs |
| Estado das entregas | Arquivo e script; vira MCP só se várias ferramentas precisarem do mesmo estado ao mesmo tempo |
| Roteamento, comandos do projeto, PR e pipeline, evals | Não: skill, context-mode, RTK, MCPs da Atlassian e do Nx e `claude plugin eval` já cobrem |
| Travas de qualidade | Nunca: ficam em hook, que pode chamar uma ferramenta de MCP se o de docs existir |
| Uso e migração de uma lib | No MCP da própria lib, não no plugin |

## Decisões

Decisões do plugin que tiveram alternativa real, com o porquê. As que são só regra estão no corpo acima.

| Decisão | Alternativas descartadas | Por quê |
|---|---|---|
| Implementação, checagem e revisão num workflow (`run-delivery`), estado por arquivo | [Subagentes em segundo plano](https://code.claude.com/docs/en/sub-agents); [agent teams](https://code.claude.com/docs/en/agent-teams) | Cinco subagentes são cinco relatórios na conversa, e a sessão principal decide cada passo; agent teams é experimental, gasta mais tokens, não tem worktree por teammate e não volta com `/resume` |
| Quem despacha vários agentes é o workflow, não um agente orquestrador | Subagente que abre subagentes (até 3 níveis por padrão) | Cada nível a mais é outro relatório, outro contexto e outro custo |
| Sem `dependencies` no `plugin.json`; o setup instala o context-mode (0.18.0) | Declarar o context-mode como dependência | Dependência ausente ou desligada faz o Claude Code recusar o plugin inteiro, sem hooks nem skills: um EDD não rodava sem ela e uma máquina sem ela perdia o zero-friction |
| A nota de código repetido bloqueia uma vez (0.5.0) | Só avisar | Aviso no Stop chega quando o agente já terminou e é ignorado |
| Campos de frontmatter: `researcher` em Sonnet com esforço médio e teto de turnos, `paths` nos pacotes de stack, sem `effort`/`model` em skill (0.51.0, [ADR 0001](adr/0001-frontmatter-fields.md)) | `effort: high` nas skills de planejamento e revisão; `context: fork` no `checking-health`; `memory` nos agentes | Esforço em skill muda o resto do turno e passa por cima da escolha da pessoa; o fork muda a conversa da skill sem medição; memória do Claude não chega aos outros agentes |
| Stacks sem pacote ganham skill pesquisada por dimensão, com caveats e checagem (0.51.0) | Pacote pronto para cada framework | O plugin continua agnóstico: nenhum conjunto de pacotes cobre tudo, e uma skill escrita da pesquisa do dia fica mais atual que um pacote parado |
| Bitbucket por REST (`bitbucket.mjs`) como caminho garantido (0.14.0) | Só o MCP da Atlassian | As ferramentas de Bitbucket do Rovo MCP exigem workspace ligado a uma organização e um admin que libere os escopos; o REST funciona com um token |
| O plano mora no checkout onde a sessão trabalha (0.26.0) | Manter no checkout principal e ajustar só a leitura; gravar no worktree de bloco o checkout de origem | No principal o plano ficava fora do branch da entrega e `deliveriesInGit` não funcionava; o WorktreeCreate não diz se é worktree de sessão ou de bloco |
| Worktree concluído medido por conteúdo (0.31.0) | Por commits (`git branch -d`); comparar com a base e com `gitHost.baseBranch` ao mesmo tempo | Squash, `integrate.mjs` e amend geram outros commits; comparar com as duas deixaria passar um commit que só desfaz algo da base. Limite: um branch cujo trabalho a base alterou de novo nos mesmos arquivos fica até alguém nomeá-lo no `finish`, que é o lado seguro do erro |
| `finish --all` só leva `landed` e `contained`; com nome, também `pushed` e `empty` | Levar tudo que foi publicado | Um branch publicado e em uso (o de uma issue) não pode sair sozinho; nomear diz que acabou |
| O worktree em que a sessão roda é marcado e removido uma hora depois | Remover na hora | O Windows não apaga a pasta atual de um programa aberto, e a sessão que marcou pode continuar nela |
| Worktree copia o registro de plugin do checkout principal (0.19.0, 0.20.1) | `claude plugin install` em cada worktree | O install busca a versão mais nova, que migra o `context.db` compartilhado e quebra o checkout principal; o update de dentro do worktree responde "already at the latest version" |
| Edição por shell barrada sempre até trazer o motivo (0.33.0) | Barrar só a primeira vez (0.27.0) | A segunda tentativa passava sem motivo, e as sessões tomaram isso como licença |
| No Codex o RTK não reescreve | Devolver `updatedInput` com `allow` | O Codex só aceita comando trocado com `allow`, que também aprova o comando e pula a aprovação dele; no Claude Code a reescrita vai sem decisão, para as regras de permissão decidirem |
| Extensão do Gemini CLI numa pasta própria (0.20.0) | Usar a pasta do plugin como extensão | O Gemini lê os hooks da extensão em `hooks/hooks.json`, o mesmo caminho do Claude Code, em outro formato |
| Três textos de changelog escritos à parte (0.10.4) | Juntar `CHANGELOG.md`, resumo e guia de migração | Têm leitores diferentes: o projeto, as pessoas e as IAs dos consumidores (decisão do Vitor, 22/12/2026) |
| Sem narração no vídeo de evidência (0.12.0) | Voz do sistema por passo | A narração ficou ruim e sobreposta; os textos na tela carregam a história |
| Os worktrees partem do remoto (0.15.0) | Do HEAD local | Commits locais que o remoto não tem não devem entrar na entrega; `worktree.base: head` mantém o jeito antigo |
| No modo `pr`, o `run-delivery` para em `ready-for-evidence` quando a entrega não está pronta (0.37.0) | Deixar o push falhar no fim do workflow | O `push.mjs` recusa a entrega que não está pronta, e o que falta (teste manual, evidências) a sessão principal completa com a pessoa; um push que falha no fim só gasta a rodada e esconde o que falta, e a lista `missing` diz o próximo passo |
| Exceção do write-guard para o worktree `delivery/<id>` com plano aberto (0.37.0) | Um agente novo só para a correção, rodando no worktree da entrega | A rodada de correção segue as regras do `implementer` (lê `agents/implementer.md`) sem ser esse tipo de agente, que pediria worktree próprio; um agente a mais é outro prompt e outro relatório para manter. A exceção vale só para a sessão cujo checkout guarda o plano da entrega, nunca para o `implementer` de bloco, e o que a correção muda passa pela checagem e pela segunda revisão |
| A trava antes do `StructuredOutput` é um PreToolUse que nega (0.37.0) | Marcar o hook do exit gate com `onFailure: "block"` | `onFailure` não vale em Stop e SubagentStop no Claude Code, e no Codex vale até em Stop; a negação do PreToolUse segura o relatório nos dois |
| `onFailure: "block"` só no write-guard de Edit, Write, MultiEdit e NotebookEdit (0.38.0) | Deixar o write-guard falhar aberto, como antes; ou bloquear também o Bash | Um guard que não roda (node ausente, erro, tempo esgotado) deixava passar a edição; agora segura. O Bash fica numa entrada própria, com o mesmo script e sem `onFailure`: um guard quebrado não pode travar todo comando de shell, inclusive os que a pessoa usaria para ver por que ele quebrou. Um erro interno numa regra (um `.git` ilegível, por exemplo) nega a escrita com o erro no motivo, em vez de derrubar o hook. O Codex lê a chave desde a 0.173 e a ignora antes; um valor fora de `continue`/`block` faz o Codex descartar todos os hooks do plugin, e um teste confere o valor. O tempo do guard subiu para 30 s, porque o tempo esgotado agora bloqueia |
| `engines` com piso `>=2.1.295` (0.38.0) | Piso mais alto (2.1.354, o do `StructuredOutput`) | O piso é uma declaração: só o Claude Code 2.1.323 em diante o aplica, e 2.1.76 a 2.1.322 ignoram a chave e instalam assim mesmo. O que o plugin precisa de verdade vem até a 2.1.295 (`onFailure`); o resto degrada sem quebrar. Um piso acima de 2.1.323 tranca quem usa a aba Code do app de desktop, que traz um Claude Code próprio e atrasado, e o canal `stable` (2.1.352). Só o `.claude-plugin/plugin.json` leva a chave: Codex e Gemini não a leem |
| Descrições das skills com até 500 caracteres (0.38.0) | Manter as descrições longas (35 mil caracteres no total) | A lista de skills do Claude Code usa cerca de 1% da janela e corta descrições quando enche, e o Codex mostra só os nomes. A avaliação de roteamento (`dev/evals/routing`) deu o mesmo acerto antes e depois (99,1%) e melhor com orçamento apertado (94,6% → 96,4% com 10 mil caracteres) |
| O agente sobe e mantém os servidores da revisão da pessoa com `serve.mjs` (playgrounds, Storybook e os serviços de `ui.services` de que dependem, como a API com o perfil), e sobe de novo depois de um e2e que usou as portas de desenvolvimento (0.39.0) | Mandar à pessoa os comandos para subir; o agente montar o comando na hora a partir de `ui.playgrounds[].start` | Numa sessão do particles o agente parou o playground e a API para o e2e (que usa a porta de desenvolvimento), não subiu de novo e mandou o Vitor rodar os comandos. Um script lê a config, preenche as portas do slot, passa o ambiente, espera responder e registra o pid; comando montado à mão esquece o perfil, a porta ou a ordem. O prazo é da chamada inteira, não por servidor, para caber no limite do Bash; o registro guarda boot e início do processo, porque pid se repete depois de reboot |
| Antes de perguntar, buscar o que já foi decidido ou feito (`decided.mjs`: ADRs, specs, entregas, changelogs, backlog e commits recentes); API pública conta só o que o consumidor alcança (0.44.0) | Confiar que a sessão lê os ADRs sozinha; contar todo `public` do diff | Uma sessão do DEV-1006 perguntou se vinte tipos e métodos Java novos do gravitons deviam ser públicos: a ADR 0046, da véspera, já tinha decidido cinco, e o resto eram métodos de classes privadas do pacote. O Vitor viu outras sessões questionarem o que outra já fizera; a busca por nome nos registros, antes de cada pergunta, acha o que a leitura geral deixa passar |
| Checagem cujo comando quebra (falha nativa de memória) roda mais uma vez e fica registrada como instável (0.40.0) | Repetir qualquer falha; marcar a ferramenta como falha conhecida; deixar cada projeto repetir no próprio script | O oxfmt 0.84.0 quebra às vezes no Windows ao encerrar (0xC0000005), depois de dizer que está tudo formatado: 1 em 352 rodadas na sessão do DEV-1006 em 28/12, e a trava o chama várias vezes por rodada. Repetir qualquer falha esconderia erro de verdade; falha conhecida compara linhas de erro, que a quebra não tem; o código de quebra nativa não é veredito sobre o código, e uma segunda quebra seguida ainda reprova |
| Hook do codegraph mantido que só roda num sistema vai para o `.claude/settings.local.json` na grafia da máquina (0.41.0) | Reescrever no `.claude/settings.json` como `codegraph` puro | O instalador do codegraph no Windows põe só `codegraph.cmd` no PATH, e o Git Bash, que roda os hooks no Windows, não usa PATHEXT: o nome puro falha lá como o `.cmd` falha no Linux (issue #1466 do codegraph, que por isso grava `codegraph.cmd` no Windows e, ao ligar o hook, reescreve a grafia do instalador para a da máquina). Nenhuma grafia roda em todo sistema, e o hook é escolha da máquina (`addons.codegraph.promptHook`). O `hook-portability.mjs --fix` também só troca `nome.cmd` por `nome` no Windows quando há um `nome` sem extensão ou `nome.exe` no PATH |
| `worktree.portShift` no arquivo do usuário, uma por distro (0.41.0) | Portas por distro na config do projeto; detectar a distro e somar sozinho | As distros do WSL 2 rodam numa VM só e dividem a rede, então a mesma porta em duas conflita; o desvio é da máquina, como `worktree.dir`. Somar pela distro daria números diferentes a cada nome e esconderia a porta que a pessoa usa; o 0 no arquivo do projeto herda o da pessoa |
| Trava de pronto insiste no que é do agente (0.39.0): a nota volta até `maxGateAttempts` enquanto falta item do agente numa entrega desta sessão, e só a pergunta de verdade à pessoa deixa o turno terminar | Avisar uma vez e deixar a sessão relatar o que falta | A sessão do DEV-1006 em 28/12 parou com a revisão, a checagem completa, as evidências e o roteiro do teste manual por fazer, e pediu licença para fazê-los; um aviso único virava mais um item do relatório |
| Pastas de entrega tiradas da base por um passo do pipeline depois do merge, com `deliveriesOnMerge: pipeline` (0.42.0) | Tirar sempre antes do PR (o `before-pr`, que continua padrão); o plugin tirar na hora do merge; manter na base | Quem revisa vê plano e evidência no PR, e o commit que só apaga a pasta rodaria o pipeline do PR mais uma vez. O merge pelo host não deixa mudar a árvore, então quem tira é o pipeline da base, que já roda (e às vezes já commita o bump da versão: a remoção vai no mesmo commit, desde que a ferramenta de release commite tudo o que está no stage; uma que commita com pathspec perde a remoção, e aí vale `--commit` ou conferir `git ls-files .zero-friction/deliveries` depois do passo de release). Plano deixado na base aparece como entrega aberta em todo checkout, por isso manter não é opção. O script só usa módulos do Node e é copiado para o repositório (`.zero-friction/bin/strip-deliveries.mjs`), porque o pipeline não tem o plugin |
| O agente acompanha o pipeline do PR que abriu, até duas rodadas de correção, e aplica a sugestão do Self-Healing localmente (0.42.0) | Esperar a pessoa avisar; deixar o Nx Cloud commitar a correção (auto-apply ou `APPLY` pelo MCP); três tentativas | Com um commit por branch, um commit do Nx Cloud quebra a regra e o próximo `push.mjs --force` para; aplicando local, o agente lê o diff, roda a tarefa e faz amend. O comando é montado pelo script a partir do id do comentário do Nx Cloud, nunca copiado do texto. Duas rodadas, porque cada uma é um pipeline inteiro e o pedido da pessoa era não perder tempo |
| `open-editor.mjs` abre o checkout no editor da pessoa só quando ela pede, solto do processo (0.42.0) | Abrir sozinho ao pedir a revisão; mandar o comando para a pessoa rodar | Abre janela na tela dela. Do WSL, o `code` do VS Code abre a janela Remote - WSL sozinho; `--remote wsl+<distro>` só quando o comando é o programa do Windows (nome terminado em `.exe` ou `.cmd`; o script `code` em `/mnt/<drive>/` não é). Na 0.43.0, depois do teste real: a distro vem de `wslpath -w /` quando `WSL_DISTRO_NAME` está vazio (sessão aberta por serviço do systemd) e vai para o `code`; sem a extensão WSL do VS Code no Windows não abre (abriria como pasta de rede, sem conexão), e só diz conectado quando aparece um processo novo do servidor do VS Code na distro |
| Full check, checagens da trava e registros proporcionais ao que mudou; caminhos que nenhuma checagem lê numa lista só (`lib/unchecked.mjs`, `paths.unchecked`) (0.42.0) | Pedir o full check inteiro em toda árvore nova; só a chave `--skip-full-check`; rodar só os itens dos projetos mudados em qualquer projeto | Um amend do DEV-1006 que só tirou 12 linhas de um hook do `.claude/settings.json` mudou a árvore e o `push.mjs` pediu de novo lint, build, testes e e2e, muitos minutos, justo o tempo perdido que o plugin foi feito para cortar. `--skip-full-check` é para push em andamento e fica dito no relatório; a passagem levada é medida pelo diff das árvores. Item de projeto só fica de fora quando nenhum outro projeto lê o que mudou (app, e2e, docs): uma biblioteca alterada pode quebrar quem a usa, e o plugin não conhece o grafo de dependências de cada stack |
| As notas de um Stop vão numa mensagem só, numeradas e na ordem: falhas aceitas e checagens puladas, registros, código repetido, unidades novas, entrega (0.45.0) | Uma nota por stop, como antes | Uma sessão parou cinco vezes seguidas sem mudança nenhuma, cada stop uma rodada inteira do hook e um relatório reescrito; cada nota mantém a própria contagem de uma vez por sessão |
| A passada com falhas conhecidas aceitas fica gravada, presa ao hash dos registros e ao fim mais próximo deles (0.45.0) | Não gravar a passada com falha aceita | Cada stop sem mudança rodava a checagem inteira de novo; um registro que vence, muda ou sai faz rodar outra vez |
| Cada entrega responde pelos próprios arquivos: os das linhas `Files:` do plano e dos blocos, mais o que a sessão mudou desde que começou e que nenhuma outra entrega nomeia; item dos arquivos do branch (registro, arquivo sem teste, full check) já nomeado para uma entrega do branch não volta para outra (0.45.0) | Contar o branch inteiro para cada entrega; marcar como da sessão tudo que ela escreveu | Três entregas num worktree receberam os mesmos 20 itens de visibilidade Java, 8 arquivos "sem teste" e o `manager.ts`, oito vezes; o que já estava no HEAD quando a sessão começou não é dela |
| A revisão grava a árvore revisada (`tree <sha>` no `Reviewed:`) e o depois da revisão é lido por conteúdo, sem mudança só de espaço; registro antigo ou árvore apagada volta à hora do arquivo (0.45.0) | Hora de modificação dos arquivos | Formatar, fazer amend ou instalar deu "924 arquivos mudaram depois da revisão" e três rodadas novas do revisor sem mudança de conteúdo |
| `Manual test: done by <pessoa> (data)` no plano vale pelo roteiro do teste manual (0.45.0) | Exigir a seção "## Manual test" sempre | A pessoa já tinha feito o teste, e a nota pedia o roteiro de novo |
| Linha `Decided:` de plano de entrega que nomeia os tipos Java conta como decisão de visibilidade, como ADR ou spec (0.45.0) | Só ADR e spec | A resposta da pessoa ficou no plano ("Decided: public API ... OK (Vitor, 2026-12-25)") e os itens voltavam a cada stop |
| Cobertura sem teste de mesmo nome: `Tested by:` (vale quando nomeia um teste que existe e importa ou cita o arquivo) ou `No own test:` (uma pasta de unidade no máximo) no plano, e spec ou teste que importa o arquivo por caminho relativo (story, mock e fixture não contam); `.storybook/` e o `bin` do package.json não são unidades (0.45.0) | Só teste com o mesmo nome; justificar em texto livre no relatório | 108 itens voltavam a cada stop; a sessão mediu cobertura e escreveu onde nenhuma checagem lia; um `bin` e o `manager.ts` do Storybook apareciam como soltos |
| `sed -i` ou `perl -i` com todo alvo fora de todo checkout passa; o comando liberado com `ZF_EDIT_REASON` é formatado e lintado depois, pelo `lint-file.mjs` num PostToolUse de Bash (0.45.0) | Barrar todo `sed -i`; deixar o lint para a trava de saída | Um `sed -i` num rascunho da pasta temporária foi barrado e levou junto os comandos do lote; 41 comandos com motivo numa sessão ficaram sem formatar até o fim |
| Varredura de reuso só nas linhas que a sessão ou o agente mudou desde que começou (0.45.0) | O branch inteiro | A nota listou 29 cópias do branch todo, testes Java de outras sessões incluídos |
| No modo auto do Claude Code (`permission_mode: "auto"`) o RTK não reescreve o comando, só diz a forma rtk (0.45.0) | Reescrever com `updatedInput` como nos outros modos | O classificador do modo auto recusa a chamada cuja entrada um hook mudou, e as outras chamadas do lote falham junto |
| Stop da sessão diz uma vez quando a versão instalada para o projeto é mais nova que a carregada: "zero-friction X loaded, Y installed: restart the session" (0.45.0) | Recarregar os hooks; não avisar | A sessão fica nos hooks da versão do início; depois de uma atualização no meio ela rodou os hooks antigos |
| Passagem gravada para a árvore em stage; nx affected depois de uma passagem; resumo do cache por item (0.45.0). O `full-check.mjs` grava a passagem para a árvore que as mudanças não commitadas fazem com tudo em stage (`git add -A` numa cópia do índice), e o commit ou amend feito delas já a tem; com mudança fora do stage ele nomeia os arquivos para pôr em stage, nunca manda commitar. Num workspace Nx, item `nx run-many -t <alvos>` sem projetos que a passagem anterior rodou com o mesmo comando roda como `nx affected -t <alvos>` desde a árvore que passou (`fullCheckAffected: false` desliga). Cada item guarda a duração e as linhas de resumo do Nx (cache local e remoto), no texto, no `--json` e na marca. Build que falha pula os itens que precisam dele (test, e2e, coverage, Storybook); `--keep-going` roda tudo. `.agents/` sai dos caminhos que nenhuma checagem lê. O full check roda uma vez, antes do push, sobre o que está em stage ou commitado | Gravar só na árvore do HEAD limpa; `--base` do commit da passagem só quando ele é ancestral do HEAD; parar tudo na primeira falha; manter `.agents/**` no padrão | Nas sessões do particles (13 a 16 minutos por full check no Windows, um commit por branch, commit só com o sim da pessoa) o full check rodou três vezes em mudanças em stage e ouviu "commit, then run it again", e depois do commit o `push.mjs` pediu outra rodada na mesma árvore; uma mudança visual pequena numa lib rodou os 9 itens de novo; o e2e rodou depois do build falhar pelo mesmo motivo; ninguém sabia se o cache ajudava; o particles guarda `CHANGES.md` e o RELEASE-SUMMARY em `.agents/`, que um script de validate lê; o amend do commit único tira o commit da passagem do histórico, então o `--base` usa um commit feito para a árvore que passou |
| Princípios como regra das atualizações do plugin (0.45.0): `dev/PRINCIPLES.md` (o mantra de que só decisões de impacto chegam à pessoa, pesquisa antes de perguntar, passo padrão em script, parcimônia, velocidade, sem vai-e-vem, evoluir sem perder o foco) e um checklist que cada mudança responde; o `.claude/CLAUDE.md` do repositório e o `improving-friction` (passo obrigatório e uma linha por peça no relatório) apontam para ele. Primeira aplicação: o push com pipeline de PR (`fullCheckBeforePush: "auto"`, o padrão) pede as checagens afetadas na árvore do HEAD e o full check só quando a mudança alcança o que elas não cobrem | Seguir só com o "Proporcional ao que mudou" da visão geral; uma regra por trava | O Vitor viu que as melhorias sempre acrescentavam peças e deixavam engessado o que não devia (o push exigindo tudo) e frouxo o que devia ser rígido (conferir o que já foi registrado); sem uma régua escrita, cada versão nova perdia o foco do pedido original |
| A trava de saída procura nos registros os nomes em forma de código das perguntas com que o turno termina (crases, `Tipo.membro`, caminhos) e segura uma vez quando ADR ou spec que o branch não escreveu, ou linha `Decided:`/`Limits:` de plano, já fala deles (0.46.0) | Confiar só no `asking-questions` rodar o `decided.mjs`; segurar toda pergunta; buscar também nos commits | Princípio 1 é a parte rígida: a busca antes de perguntar estava só no texto da skill, e sessões seguiram perguntando o que outra já tinha decidido. Limites: até 12 nomes, 400 arquivos e 1,5 s; cada nome aparece uma vez por sessão, e o arquivo que a mensagem já cita não conta |
| A mesma falha (comando, arquivo, primeira linha de erro) contada por branch entre stops e sessões; na terceira seguida a nota manda pesquisar e, se não der para corrigir aqui, registrar em `Limits:` ou como falha conhecida com a pessoa (0.46.0) | Contar só as tentativas da sessão (`maxGateAttempts`); parar de segurar na terceira | Princípio 5: a sessão batia na mesma tecla dizendo "agora vai"; o contador de tentativas zera a cada sessão e não diz que é a mesma falha. Erro que muda recomeça a conta; passada zera tudo |
| A aparência de um componente (só arquivos de estilo ou template numa pasta, `confinedVisual`) tem como evidência um print; sem roteiro de teste manual, vídeo nem servidores, a não ser que a pessoa peça; na nota da entrega aberta, o que a sessão mudou ser só isso deixa evidência e roteiro da entrega como contexto (0.46.0) | Ler o tamanho do pedido no plano (o pedido pequeno não tem plano); manter o conjunto inteiro de evidências para toda mudança visual | Princípios 3 e 4: um `max-width` numa árvore levou uma hora entre verificações, evidências e roteiro. Sem sinal de tamanho que o `ready.mjs` leia, o sinal é a forma da mudança |
| Segunda revisão pulada quando a correção tem menos de 20 linhas e cada trecho fica a até 5 linhas de uma linha que um achado nomeou (`fix-size.mjs`), dito no relatório (0.46.0) | Revisar sempre de novo; pular a critério da sessão | Princípios 3 e 4: uma correção de duas linhas na linha apontada rodava outra rodada inteira do revisor; o script decide igual em toda sessão. Limite: o `run-delivery` ainda roda a segunda olhada depois da rodada de correção |
| Com `commits.landing: "single"` e mais de um commit, o `push.mjs` nomeia `push.mjs --squash`, e a sessão roda sem perguntar: junta só os commits do próprio branch (`commit.mjs squash`, com a mensagem do primeiro e as linhas de mudança dos outros) e empurra com lease quando os antigos estavam no remoto; commit de outro autor recusa e vai para a pessoa (0.46.0) | Só imprimir o comando e pedir a mensagem; perguntar antes de todo squash | Em `single` cada `commit.mjs` já emenda o commit único sem pergunta, e o push foi pedido; juntar é o que a convenção manda, não decisão nova. O trabalho de outra pessoa sob a mensagem do primeiro é decisão dela |
| Entrega aberta do branch só é da sessão quando o trabalho dela alcança a entrega: editou o plano ou os blocos (no git ou, para plano ignorado, em disco depois do início), um `run-delivery` a nomeou, ou mudou um arquivo que as linhas `Files:` dela nomeiam (a única entrega aberta sem `Files:` fica com qualquer mudança; com várias abertas, a única sem `Files:` fica com o arquivo que nenhuma outra nomeia); quando só tocou arquivos, registros, visibilidade Java e arquivos sem pasta ou teste valem só para o que a sessão mudou; as outras entregas viram uma linha de contexto que só acompanha outra nota (0.47.0) | Dar a toda entrega o arquivo que nenhuma nomeia (como na 0.46.0); mostrar a nota uma vez para a entrega de outra sessão | Princípios 3 e 4: num branch de commit único com vários planos, uma correção pequena foi cobrada pela API Java nova, helpers sem teste, um arquivo solto e a revisão de 1394 arquivos de duas outras entregas, duas vezes. Limite: com mais de uma entrega aberta sem `Files:`, nenhuma é cobrada pelo arquivo que ninguém nomeia (cada uma só ganha a linha de contexto); os registros da própria mudança continuam na nota de registros |
| Spec que cobre só arquivos compartilhados (`nx.json`, `project.json`, tsconfig, pipeline, ou arquivo que os `targets` de duas specs pegam) só pede linha de Histórico quando as linhas mudadas ali nomeiam o assunto: palavra do nome da pasta (`dev-ports` → port) ou nome distinto que a spec escreve em forma de código (`{port}`, `portShift`, `6017`); o item conta e nomeia os arquivos que a spec cobre (0.47.0) | Pedir a spec para todo arquivo de config que os `targets` pegam; tirar os arquivos compartilhados dos `targets` | Princípio 3: uma mudança de cache no `nx.json` pediu linha na spec de portas sem porta mudada, e a sessão gastou o turno explicando. Limite: um nome da spec escrito em texto corrido, sem forma de código, não conta |
| Comando com `NX_NO_CLOUD=true`, `--no-cloud`, `--skip-nx-cache`, `NX_SKIP_NX_CACHE` ou `NX_DAEMON=false` contado por sessão no PostToolUse de Bash; do terceiro em diante, com Nx Cloud ligado no `nx.json`, uma linha de contexto por sessão diz o que cada um desliga, pede para tirar sem motivo (sem token, offline, medição a frio) e nomeia a instrução do repositório que o pede; `cache-flags.mjs` e `checking-health` acham essas instruções (0.47.0) | Travar o comando; reescrever o comando tirando a flag; contar no fim do turno lendo a transcrição | Princípios 2 e 4: sessões digitaram `NX_NO_CLOUD=true` 192 vezes em seis dias por uma linha da skill de Nx do próprio repositório, e cada run perdeu o cache do CI. Uma flag pode ter motivo, então a nota informa e não trava; a contagem é uma regex por comando |
| No Angular, a checagem de tipos que vale para templates é a do compilador Angular (`ngc -p <tsconfig do build> --noEmit`, `ng build`, `nx run <p>:build`); `tsc` em qualquer forma, o `typecheck` que o `@nx/js/typescript` infere, `ngc` em tsconfig de solução ou de spec e `strictTemplates: false` não leem template; `angular-typecheck.mjs` aponta o alvo que não lê e o `setting-up-projects` propõe o `ngc` como checagem afetada (0.47.0) | Deixar o template só para o build no `fullCheck`; pôr o build em `affectedChecks` | Princípio 5: uma checagem passou sem ler o template, a sessão chamou de verificado, e o build achou o erro depois. O `ngc --noEmit` checa tipos e templates sem empacotar. Limite: o script lê os alvos declarados e o inferido pelo plugin de TypeScript do Nx, não roda `nx show project` |
| `setup/plugin-sync.mjs` mostra os registros do zero-friction no `installed_plugins.json` para o checkout principal e cada worktree e, com `--apply`, leva todos à versão mais nova instalada: `claude plugin update` no principal quando ele está atrás, e o registro que o CLI não alcança (o de cada worktree; o do principal quando o CLI o deixa atrás) apontado para a cópia mais nova em disco, com backup; `--prune` tira os de pastas sumidas. A nota de versão do Stop o nomeia quando um reinício ainda carregaria um registro mais velho, e lê o `git worktree list` só quando algum registro é mais novo que o carregado. Pasta dos plugins segue `CLAUDE_CONFIG_DIR` (0.48.0) | Rodar `claude plugin update --scope local` em cada worktree; reescrever sempre o arquivo; criar registro por worktree na criação | No WSL, `update` e `install` atualizaram o registro do principal (0.47.0) e deixaram o do worktree DEV-1006 em 0.44.0; testado na 2.1.358: no worktree o CLI responde pelo registro do principal, então não há comando oficial para o do worktree. Princípio 2: passo padrão em script. Não acrescenta passo à pessoa; a criação do worktree segue copiando o registro do principal (já não nasce velho) |
| Runs de commits antigos do mesmo branch que ainda rodam param sem perguntar quando o commit novo já tem o seu: o `pr-pipeline.mjs` faz isso a cada leitura (Bitbucket `POST /pipelines/{uuid}/stopPipeline`, `write:pipeline:bitbucket`, conferido no `api.bitbucket.org/swagger.json` em 2026-12-31; GitHub `POST /repos/{o}/{r}/actions/runs/{id}/cancel`, Actions write, docs lidos em 2026-12-31). Só runs que um push disparou, criados antes do run do commit novo; nunca run manual, agendado ou `custom`, nem no branch base, cujos runs publicam. O que não dá para parar (token sem o escopo, MCP sem ferramenta de parar) vira uma linha de limitação no relatório, uma vez (0.50.0) | Perguntar à pessoa; parar logo depois do push, antes do run novo existir; deixar para a configuração do pipeline | Regra do Vitor (31/12): uma sessão do particles perguntou três vezes se parava o pipeline 239, de um commit antigo, que rodou mais de uma hora. O `push.mjs` não espera o run novo (o Bitbucket leva até um minuto para criá-lo); a leitura do pipeline, que a sessão já faz a cada minuto ou dois, vê os dois. O Bitbucket não tem cancelamento automático (BCLOUD-23526, "Gathering Interest", lido em 2026-12-31); no GitHub, `concurrency` com `cancel-in-progress` resolve no próprio workflow, e o `tuning-pipelines` o propõe como passo 0 |
| `--help` e `-h` nunca rodam um script: o `isMain` imprime o comentário do topo do arquivo e sai com 0 (0.50.0) | Tratar `--help` script a script; deixar | Uma sessão rodou `push.mjs --help` para ler o uso e o push saiu. Um ponto só cobre os mais de oitenta scripts |
| A sessão num worktree escreve em caminho fora de qualquer checkout git (o scratchpad na pasta temporária, rascunho de mensagem de commit) (0.50.0) | Liberar só a pasta temporária do sistema; manter a trava | A trava é contra mudar outro checkout; o scratchpad não é checkout, e duas sessões foram paradas ao gravar um roteiro de gravação e um rascunho ali. Outro repositório e o checkout principal seguem travados |
| O `records.mjs` com `only` (uma entrega) lê o que a mudança traz no branch inteiro e só limita os arquivos que devem registro (0.50.0) | Pôr as specs nas linhas `Files:` | Uma entrega cujas linhas `Files:` nomeiam só código via toda linha de Histórico que o branch acrescentou como faltando: três notas seguidas, e a sessão provando à mão com o `records.mjs` sem `only` |
| Revisão gravada sem árvore (antes de 0.45.0, ou árvore que o git apagou) compara por conteúdo com o commit em que o reflog do HEAD diz que ele estava na hora da revisão; data de arquivo só quando o reflog não alcança (0.50.0) | Só data de arquivo; pedir revisão nova | Datas de arquivo contaram 680 arquivos mudados depois da revisão, quando eram 103; a sessão achou o commit no reflog à mão e perguntou à pessoa se refazia a revisão |
| Cena do roteiro de vídeo com `mocks` (`page.route`): respostas por URL em ordem, de arquivos ao lado do roteiro (0.50.0) | Gravar só o que não chama servidor; cada sessão escrever o seu gravador | As duas sessões escreveram um gravador próprio de 8 KB para simular o modelo como o e2e faz, e os hooks seguraram cada um uma vez |

## Limites da plataforma que moldam o desenho

Fatos de fora do plugin, com a data em que foram lidos ou testados.

- **Plugin não carrega `CLAUDE.md` próprio.** A [documentação de plugins](https://code.claude.com/docs/en/plugins-reference) manda usar skill ou hook, então a base entra por um hook SessionStart, com limite de 10 mil caracteres: acima disso, o `additionalContext` vira o caminho de um arquivo e uma prévia de 2 mil caracteres (27/12/2026). O matcher `startup|resume|clear|compact|fork` faz a base entrar também em `--fork-session`, `/branch` e conversa mandada para segundo plano ([hooks](https://code.claude.com/docs/en/hooks.md), 23/12/2026).
- **Dependência de plugin.** `dependencies` no `plugin.json` instala junto, mas a ausente ou desligada faz o Claude Code recusar o plugin inteiro (no `-p`, só o `--debug` conta), e uma de outro marketplace só carrega com `allowCrossMarketplaceDependenciesOn` ([docs](https://code.claude.com/docs/en/plugins/dependencies.md), 23/12/2026; testado com dois plugins de teste).
- **Agentes de plugin ignoram hooks, `mcpServers` e `permissionMode` declarados neles** ([docs](https://code.claude.com/docs/en/sub-agents)). As travas vão no `hooks.json` do plugin e na lista de ferramentas de cada agente.
- **Subagente pode abrir subagente** até 3 níveis por padrão (`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`; [docs](https://code.claude.com/docs/en/sub-agents.md), 23/12/2026).
- **`SubagentHandback`** (Claude Code v2.1.271+, modo auto): o subagente entrega o relatório por essa ferramenta, e o texto do SubagentStop é só o fechamento (23/12/2026).
- **Contexto do subagente:** o subagente não recebe o que o SessionStart pôs na sessão; o `additionalContext` de um hook SubagentStart chega a ele (27/12/2026).
- **`StructuredOutput`:** desde o Claude Code 2.1.354 (21/12/2026), um hook SubagentStop não segura mais a chamada `StructuredOutput` de um subagente, que é como um agente de workflow devolve o JSON; só um PreToolUse nessa ferramenta pode negá-la (lido em 27/12/2026). A entrada do Stop traz `background_tasks` (Claude Code 2.1.145+), por onde a trava vê um workflow ainda rodando.
- **`last_assistant_message`:** a entrada do Stop e do SubagentStop traz o texto da última resposta do turno desde o Claude Code 2.1.47; antes da 2.1.339, um turno que terminava sem texto podia trazer a resposta de um turno anterior ([hooks](https://code.claude.com/docs/en/hooks) e [changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md), lidos em 28/12/2026). A trava de pronto lê o fim dessa mensagem para deixar passar a pergunta de verdade à pessoa; numa versão mais velha, uma pergunta antiga pode deixar passar um turno sem texto.
- **Lista de skills:** o Claude Code reserva para a lista de skills cerca de 1% da janela de contexto e corta descrições quando ela enche; o Codex lista só os nomes por padrão desde a 0.176 (27/12/2026).
- **Worktree nativo.** `isolation: worktree` cria o worktree em `.claude/worktrees/`, bloqueia edição fora dele e limpa os vazios ([docs](https://code.claude.com/docs/en/worktrees)); o `.worktreeinclude` copia arquivos ignorados. Quando um subagente ou agente de workflow termina, o Claude Code mantém o worktree que um hook WorktreeCreate fez e não roda o WorktreeRemove (23/12/2026). `claude -p --worktree <nome>` roda o WorktreeCreate do plugin (Claude Code 2.1.357, 23/12/2026).
- **Plugins por pasta.** Instalação com escopo `project` ou `local` fica registrada por caminho em `installed_plugins.json` (`projectPath`), na pasta `plugins` de `CLAUDE_CODE_PLUGIN_CACHE_DIR`, `$CLAUDE_CONFIG_DIR` ou `~/.claude`. Na 2.1.358 no Linux (testado em 30/12/2026 com marketplace git local e hook que grava o `CLAUDE_PLUGIN_ROOT`), uma sessão num worktree carrega o registro do checkout principal, e o do próprio worktree só quando o principal não tem; o `settings.local.json` também fica no principal, menos no Windows ([settings](https://code.claude.com/docs/en/settings), lido em 30/12/2026). No worktree, `claude plugin update --scope local` responde pelo registro do principal ("already at the latest version") e `install` diz que já está instalado. Versões antigas e o Windows não foram testados; lá um worktree novo ficava com o plugin "ativado mas não instalado". `claude plugin update` rodado num worktree compara com a instalação mais nova de qualquer pasta e pode responder "already at the latest version" (Aura, 23/12/2026). A gravação do registro sem trava perdia entradas com worktrees criados juntos e, no Windows, falhava com `EPERM` (26/12/2026).
- **context-mode** guarda um `context.db` por repositório, compartilhado pelos checkouts, e o migra para frente; uma cópia mais velha recusa ("context.db schema is version 9, expected 6"). O banco não volta; a saída é atualizar o context-mode do checkout principal, como diz o `ctx_doctor` (23/12/2026).
- **Confiança de pasta** do Claude Code fica por caminho em `~/.claude.json` (ou `$CLAUDE_CONFIG_DIR/.claude.json`), `projects["<pasta>"].hasTrustDialogAccepted`, com barras normais no Windows. Uma sessão gravando o mesmo arquivo no mesmo instante pode desfazer a cópia (23/12/2026).
- **Workflows no plano Pro** precisam ser ligados em `/config` ([docs](https://code.claude.com/docs/en/workflows)).
- **Claude Code na web:** os marketplaces declarados no repositório não são adicionados; sem adicionar o marketplace em claude.ai/customize/plugins, nenhum hook do plugin roda lá. Atualização em segundo plano de repositório privado precisa de credencial git sem prompt; `CLAUDE_CODE_PLUGIN_KEEP_MARKETPLACE_ON_FAILURE=1` mantém o último checkout ([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace), 23/12/2026).
- **`claude plugin eval`:** o alvo é a pasta do plugin (Claude Code v2.1.269+); `plugins` recebe pastas relativas ao caso; `add_dirs` fica em `context:` e só aceita pastas dentro do caso; `max_turns` padrão 10; conceder Bash exige o sandbox do sistema ([docs](https://code.claude.com/docs/en/plugin-evals.md), 23/12/2026).
- **`onFailure` e `engines`:** `onFailure` (`continue` ou `block`) faz um hook `command` que não roda, sai com código fora de 0 e 2, estoura o tempo ou devolve JSON inválido agir como o código 2; vale no PreToolUse e não em Stop, SubagentStop nem hook assíncrono (Claude Code 2.1.295; [hooks](https://code.claude.com/docs/en/hooks.md), 28/12/2026). O Codex lê a mesma chave desde a 0.173.0 (02/12/2026, commit a1afa12273 do openai/codex), ignora chaves desconhecidas no hook e descarta o arquivo de hooks do plugin inteiro quando o valor é outro (testado com Codex 0.172.0 e 0.180.0, 28/12/2026). `engines.claude-code` (Claude Code 2.1.323): fora da faixa o plugin não instala, não atualiza nem carrega; 2.1.76 a 2.1.322 ignoram a chave e 2.0.15 a 2.1.75 recusam o manifesto ([manifest-reference](https://code.claude.com/docs/en/plugins/manifest-reference.md), 28/12/2026).
- **Codex:** aceita `updatedInput` só com `permissionDecision: "allow"` e marca o hook como falho sem isso ([hooks do Codex](https://learn.chatgpt.com/docs/hooks), 23/12/2026). Grava a confiança de cada hook contra o hash dele, e uma atualização que muda um script do plugin pede nova revisão mesmo com o hook igual ([hooks](https://learn.chatgpt.com/docs/hooks.md), 26/12/2026, lido de novo em 27/12/2026). A edição chega como `apply_patch`. Codex CLI 0.180 aceitou o marketplace do plugin e mostrou as 28 skills (23/12/2026).
- **Gemini CLI:** desde 18/06/2026 só funciona com chave paga da API Gemini ([aviso do Google](https://developers.googleblog.com/en/an-important-update-transitioning-gemini-cli-to-antigravity-cli/), 19/05/2026). Lê hooks de extensão em `hooks/hooks.json`; lê skills de `.agents/skills` só em pasta confiável, e um worktree fora do repositório precisa de confiança própria (Gemini CLI 0.74, 23/12/2026).
- **Antigravity CLI (`agy`),** o sucessor, tem plugins (`agy plugin import gemini`), hooks (PreToolUse, PostToolUse, SessionStart, Stop) e lê `.agents/skills` e `AGENTS.md` por padrão ([migração](https://antigravity.google/docs/cli/gcli-migration/), 23/12/2026).
- **MCP 2026-07-28:** sem estado, sem `initialize`, `server/discover` obrigatório e a versão no `_meta` de cada pedido ([changelog](https://modelcontextprotocol.io/specification/latest/changelog)). O cliente do `mcp-eval.mjs` sonda com `server/discover` e cai para `initialize` num servidor antigo.
- **Atlassian MCP:** os endpoints v1 (`mcp.atlassian.com/v1/sse`, `/v1/mcp`, `/v1/mcp/authv2`) passam sozinhos para o v2 em 01/03/2027; o v2 é outro recurso OAuth e pede novo login; documenta autenticação por cabeçalho; só as ferramentas primárias aparecem pelo nome, as outras por `discover` e `executeRead`/`executeWrite`; tem `uploadAttachmentToJiraIssue`. As ferramentas de Bitbucket funcionam por OAuth 2.1 ou API token depois que um admin libera `read_bitbucket`/`write_bitbucket` (23/12/2026). A API do Bitbucket não anexa arquivos em comentário de PR (22/12/2026).
- **Windows:** o git não apaga a pasta atual de um programa aberto, nem uma pasta com o índice do codegraph aberto por `codegraph serve --mcp`; junções que o git não apaga deixam a pasta para trás; `rtk rewrite` imprime a forma certa e sai com código diferente de zero, então o plugin lê a saída (Git Bash, 22/12/2026). `git worktree move` recusa worktree com submódulo. Um hook `command` roda no Git Bash no Windows (no PowerShell quando não há Git Bash) e no sh no macOS e no Linux; `shell: "powershell"` fixa o shell ([hooks](https://code.claude.com/docs/en/hooks), 29/12/2026). O Git Bash não aplica PATHEXT: acha `nome.exe` e o shim sem extensão do npm pelo nome puro, nunca um `.cmd` sozinho (issue #1466 do codegraph, 29/12/2026); a forma exec (`args`) no Windows precisa do `.exe` de verdade.
- **WSL:** as distros do WSL 2 rodam na mesma VM e dividem a rede, então a mesma porta em duas distros conflita; um repositório em `/mnt/c` é lido através da fronteira do Windows (lento, watchers perdem mudanças); cada distro tem o próprio git, `gh` e home, então a memória da máquina e a do Claude Code do Windows não aparecem lá; `wsl.exe -l --running -q` responde em UTF-16 pela interop (sessão nas distros do WSL, 29/12/2026).
- **Ferramentas de evidência:** o screencast do Playwright existe a partir da 1.59; o `ffmpeg-static` não traz ffprobe; o `ffmpeg-free` do Fedora não tem o codificador H.264 (o `ffmpeg` vem do RPM Fusion) (22/12/2026).

## Perguntas em aberto

- **Primeira suíte de EDD do plugin contra o fluxo atual**, com três pedidos reais (pequeno, médio, grande), somando uma peça por vez: fluxo atual; + RTK e context-mode; + base; + codegraph; + agentes e workflow. Métrica principal: custo por entrega aprovada (tokens e tempo até a aprovação), ao lado de retrabalho e falhas achadas depois. Planejada desde a 0.1.0, não rodada. Recomendado: rodar quando houver pedidos reais registrados do Zero e do particles.
- **Subagentes, workflow e agent teams no mesmo caso médio**, em tempo, tokens e resultado. Planejado desde a 0.1.0, não rodado.
- **`upgrading-dependencies`:** seguir as migrações oficiais de Angular, Nx ou Storybook num worktree e rodar a validação completa. Candidata desde a 0.1.0; hoje a regra 3 da base e os pacotes de stack cobrem parte. Recomendado: só como skill se o `improving-friction` achar o padrão repetido.
- **Hook de prompt do codegraph:** só volta se o EDD mostrar ganho.

## Não confirmado

- Se o Nx MCP foi testado com Bitbucket (anotado em 12/2026, 0.1.0).
- Se oxlint roda plugins de ESLint em templates Angular; a documentação dizia que plugins em JS ainda não leem formatos como Vue, Svelte e Angular, e o oxfmt estava em beta (0.82) (12/2026).
- Se o codegraph entende templates Angular e injeção de dependência (12/2026).
- Se nada da sessão em segundo plano entra no contexto da principal: a documentação de agent view diz só que conversas separadas não se misturam sozinhas (12/2026).
- Se `agent()` do workflow aceita tipo de agente e isolamento como opção em todos os casos (0.1.0; o `run-delivery` usa `agentType`).
- O `winget install` real do ffmpeg e do RTK (só testado em Linux na nuvem, 22/12/2026).
- O MCP da Atlassian v2 real, com login (22/12/2026).
- Push e merge reais num Bitbucket (22 e 23/12/2026; as chamadas REST só foram testadas com servidor falso).
- O hook commit-msg no Windows, onde o Git Bash roda o `sh` (23/12/2026).
- `rtk init -g --hook-only` (os downloads do GitHub estavam bloqueados no ambiente que escreveu, 22/12/2026).
- Letras de unidade no Windows e `git worktree move` entre discos (23/12/2026).
- O app do Codex com os worktrees em `$CODEX_HOME/worktrees` (23/12/2026).
- Hooks do Antigravity CLI e o `agy plugin import` da extensão do Gemini (23/12/2026).
- Com auto-update ligado no marketplace do context-mode, se o Claude Code pode atualizar um registro antes de outro e separar versões entre checkouts (23/12/2026).
- `install-stack-skills.mjs --update` sobre as skills reais do particles (23/12/2026).
- Licenças: context-mode usa Elastic License 2.0 e partes do RTK usam BUSL-1.1; as duas permitem uso interno, mas não são código aberto no sentido estrito (12/2026).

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
| Sessão coordenadora com brief longo e blocos de régua | O estado passava por mensagem | Workflow e arquivo de estado |
| Validação da pessoa em todo ticket | Etapa fixa | Só para mudança com tela |
| Quatro revisores fixos | Revisão do mesmo tamanho para tudo | Um `reviewer` com 4 lentes; 4 em paralelo só em entrega grande ou com API pública |
| Suíte local inteira a cada entrega | Medo de quebrar algo longe | Local roda o afetado; o completo roda uma vez antes do push e no pipeline |
| Scripts de fluxo próprios em cada projeto (commit, push, portas, cópias, arquivos congelados) | O plugin não tinha onde configurar | Config: `commits`, `gitHost.push`, `worktree.ports`, `mirror`, `paths.frozen` |
| "Pronto" dito sem conferir | A sessão decide sozinha quando terminou | `ready.mjs`, `records.mjs` e a trava de saída |

Referências externas usadas: [mattpocock/skills](https://github.com/mattpocock/skills) (formato das perguntas, fatias verticais, ADR com critério), [caveman](https://github.com/JuliusBrussee/caveman) (regras de clareza), [ponytail](https://github.com/DietrichGebert/ponytail) (escada de reuso), [context-mode](https://github.com/mksglu/context-mode), [codegraph](https://github.com/colbymchenry/codegraph), [RTK](https://github.com/rtk-ai/rtk), [oxlint e oxfmt](https://oxc.rs/blog/).

## Histórico

Uma linha por versão. O detalhe de cada correção está no commit da versão (`git log`).

| Data | Versão | Mudança | Motivo |
|---|---|---|---|
| antes de 2026-12-12 | 0.1.0 | Primeira versão: base, skills de fluxo, três agentes, `run-delivery`, hooks; WorktreeCreate cria o worktree ele mesmo; `assemble-delivery` num worktree próprio; `close-plan` com `--dry-run` e `--check` | Trocar a esteira fixa por etapas pelo tamanho do pedido |
| antes de 2026-12-12 | 0.2.0 a 0.3.0 | Sem registro (antes do histórico do git) | - |
| 2026-12-12 | 0.3.1 | evals: convert the setup-stack cases to the case.yaml format | Formato oficial do `claude plugin eval` |
| 2026-12-12 | 0.3.2 | Setup writes stack skills through a script and checks them | O Claude Code pede aprovação para escrever em `.claude/`, e sem ninguém o setup falhava |
| 2026-12-12 | 0.3.3 | install-stack-skills: copy into place when the folder rename fails | Troca de pasta falhava em alguns sistemas |
| 2026-12-12 | 0.3.4 | Text for people in the person's language; ADRs in docs/adr | Pedido do Vitor (pasta "adr") |
| 2026-12-12 | 0.4.0 | projects list, folder specs, configurable evidence, full EDD coverage | Workspace com vários projetos; uma pasta por assunto |
| 2026-12-13 | 0.4.1 | Evidence polish from a real Storybook run | Primeiro uso real da evidência |
| 2026-12-13/14 | 0.5.0 | Config com JSON Schema e `validate`, `tagRules`, `workspace-projects.mjs`; `targets` nas specs, "Mesma palavra, outro sentido", `retire`; critério de ADR com Alternativas; custo do Nx por stack; nota de repetição bloqueia uma vez | Config conferível e specs ligadas aos arquivos |
| 2026-12-14 | 0.6.0 | Repo por contexto (`scripts/<contexto>/`, `dev/`); `check-recorder.mjs`; `docsKeptAsReference`; `run-delivery` em `branch-only` por padrão; coluna Issue pela `issuePattern` | Repo arrumado e correções da revisão final |
| 2026-12-14 | 0.7.0 | Pasta de trabalho do EDD fora do repo; linha `Reason:` no plano; `ui.budgets`; `agents-block.mjs`; `.worktreeinclude` por `git ls-files`; `check-browser.mjs` | Rodadas de EDD empilhavam ao lado do clone |
| 2026-12-13 | 0.7.1 | content-sized evidence video, trace EDD round, health and workshop fixes | Achados do EDD |
| 2026-12-14 | 0.8.0 | Perguntas que os docs antigos deixam abertas; rodadas em `asking-questions`; `token-guide.mjs`; opção `api_user` | Migração sem perder lacunas; tokens explicados na conversa |
| 2026-12-15 | 0.9.0 | Pacotes de domínio; `contrast.mjs` e `a11y-scan.mjs`; pesquisa proativa | Preocupações que atravessam stacks, com script onde texto não basta |
| 2026-12-22 | 0.10.0 | Camada de config do usuário; memória da máquina para o projeto; `skill-evals.mjs` e `mcp-eval.mjs`; complementos por script (`addons.mjs`); gerúndio só sugerido | Preferências pessoais sem mudar o time; o que se aprende fica no projeto; EDD no projeto |
| 2026-12-22 | 0.10.1 | `rtk rewrite` lido pela saída, não pelo código de saída | No Windows saía com erro e a forma certa |
| 2026-12-22 | 0.10.2 | Entrega a partir de uma issue existente; `issueUpdates` | A issue é o pedido; escrever nela como o projeto escolheu |
| 2026-12-22 | 0.10.3 | Convenção de commits e origem do changelog; `writing-commit-messages` | Changelog gerado dos commits lia errado |
| 2026-12-22 | 0.10.4 | Renderer do changelog para linhas de mudança, escopo por lib, três textos | Decisão do Vitor: três leitores, três textos |
| 2026-12-22 | 0.10.5 | Backlog; export público de lib publicada conta como usado | Planos para depois sem entrega parada; consumidores de fora |
| 2026-12-22 | 0.11.0 | Vídeo de evidência com cenas, legendas, som opcional, folha de contato, página de revisão e envio | Nível do vídeo do particles, mais simples |
| 2026-12-22 | 0.11.1 | Correções do primeiro vídeo real | Gravação no Aura |
| 2026-12-22 | 0.12.0 | Sem narração; legendas e cartões em lugar fixo, pelo tempo de leitura | A narração ficou ruim e sobreposta |
| 2026-12-22 | 0.12.1 | Textos em sincronia com a imagem | Entravam cerca de 2 s atrasados |
| 2026-12-22 | 0.13.0 | Anel no estilo de foco do projeto (`evidence.video.ring`), transições suaves | O destaque tinha de seguir o design system |
| 2026-12-22 | 0.13.1 | Anel sai quando o alvo some, sem piscar no fim, volume da música com `loudnorm` | Regravação no Aura |
| 2026-12-22 | 0.13.2 | Anel sai na hora, sem piscar no fim | Regravação no Aura |
| 2026-12-22 | 0.14.0 | ffmpeg instalado pelo setup; Atlassian MCP v2; Bitbucket por REST | v1 desligado em 2027; REST é o caminho garantido |
| 2026-12-22 | 0.15.0 | Worktrees partem do remoto, com o nome do worktree, índice do codegraph e portas próprias | Achados da migração do particles |
| 2026-12-23 | 0.16.0 | Push e commit por config (`push.mjs`, `commit.mjs`, `git-hook.mjs`), portas por serviço, `published.mjs`, `changedLines`, `paths.frozen`, `mirror`, skills de stack atualizáveis, regras do projeto na revisão, base local, plugin em cada worktree | Revisão do particles contra o plugin: scripts próprios viraram config |
| 2026-12-23 | 0.17.0 | `worktree.dir`, `wt.mjs` para qualquer agente, `zf.mjs` | Mesmos worktrees no Claude Code, Codex e Gemini CLI |
| 2026-12-23 | 0.18.0 | Sem dependências de plugin; evals desligam os plugins que mudam respostas | Dependência ausente derrubava o plugin inteiro |
| 2026-12-23 | 0.18.1 | `config.mjs set worktree.dir --user` | A pasta dos worktrees é da máquina |
| 2026-12-23 | 0.19.0 | Base local que vence avisa, `--base`, daemon do codegraph parado antes de remover, registros órfãos, registro copiado do principal, `worktree.install: auto` | Teste no Aura |
| 2026-12-23 | 0.19.1 | `move` tira os registros da pasta antiga; `remove` só mantém branch com commits próprios | `wt.mjs move` do DEV-1006 |
| 2026-12-23 | 0.19.2 | `move` leva a confiança do Claude Code; nada de install novo quando a cópia do principal sumiu | Sessão remota recusada; `context.db` migrado |
| 2026-12-23 | 0.20.0 | O plugin no Codex e no Gemini CLI | Proposta entre IAs |
| 2026-12-23 | 0.20.1 | Worktrees seguem as versões de plugin do checkout principal | `claude plugin update` no worktree deixava a versão velha |
| 2026-12-23 | 0.21.0 | Pesquisa atualizada com fontes datadas; pesquisa e setup põem as fontes recentes primeiro | Revisão das documentações em 23/12/2026 |
| 2026-12-23 | 0.22.0 | "Atualizar" é a última versão; branch grava de onde partiu; integrate, PR e confiança contam a partir da base certa; config do branch de início | Entregas a partir do DEV-1006 |
| 2026-12-23 | 0.23.0 | Migração de ferramenta nunca é pequena; outros checkouts e cópias de pacote velhas mostrados; ADR para uma série | Migração de builder no particles |
| 2026-12-24 | 0.24.0 | Falha aceita fora da entrega (`known-failures.mjs`) para o laço da trava sem deixar erro novo passar | A trava barrava o turno de novo a cada vez |
| 2026-12-24 | 0.25.0 | Registros antes do PR (`records.mjs`): specs em todo formato, ADRs, changelog, skills de uso | Pedido do Vitor |
| 2026-12-24 | 0.26.0 | O plano mora no checkout onde a sessão trabalha | Plano criado no principal, fora do branch da issue |
| 2026-12-24 | 0.27.0 | Trava por sessão e por agente, entrega em stage, perguntas de custo e acesso, pasta própria por unidade, `permission-conflicts.mjs` | Falhas de duas sessões no particles |
| 2026-12-24 | 0.28.0 | Gates de ADR, full check antes do push, visibilidade no Java, portas de teste | Sessão de integração dos modelos |
| 2026-12-25 | 0.29.0 | O resumo de release acompanha cada entrada do `CHANGES.md`, conferido antes do push | Seis mudanças ficaram fora do resumo |
| 2026-12-25 | 0.30.0 | "Pronto" por script (`ready.mjs`, `new-units.mjs`, `check.mjs`, `themeSwitch`, `Reviewed:`, `Decided:`) | Entrega visual dita pronta sem plano, revisão nem prints certos |
| 2026-12-26 | 0.31.0 | Worktree concluído sai do disco com o branch (`wt.mjs finish`, integrate, início da sessão, trava de saída) | Worktrees de tarefas integradas ficavam dias no Aura |
| 2026-12-26 | 0.32.0 | Reaproveitar o que existe (`reinvented.mjs`), espaçamento pela estrutura, full check antes de "nada pendente" | Revisão do Vitor no editor e no chat do particles |
| 2026-12-26 | 0.33.0 | Worktrees em paralelo, update de plugin de um worktree, `remove --discard`, commit dos blocos, edição por script com motivo, linha `Decisions:` | Falhas relatadas pela sessão do particles |
| 2026-12-26 | 0.33.1 | Bloco que não pode commitar é pedido uma vez e entrega em stage | A trava prendeu um bloco proibido de commitar |
| 2026-12-26 | 0.34.0 | Sem pergunta para o que o agente decide, sem pedir de novo o que a pessoa não consegue (`Limits:`), teste manual antes do commit | Falhas na sessão do DEV-1006 |
| 2026-12-27 | 0.35.0 | Onde mora o componente decide o próximo passo (`component-home.mjs`, `reuse.requestSkill`); a checagem de tela lê o layout | Pedido do Vitor: reuso e espaçamento valem para o plugin |
| 2026-12-27 | 0.35.1 | O excedente de uma skill de uso vai para a skill do assunto que trata | Reforço do Vitor |
| 2026-12-27 | 0.36.0 | Stories numa pasta, estilo com dono (`stylesHome`), componente novo comparado, reuso bem feito (`reuse.md`) | Falhas na sessão do DEV-1006 |
| 2026-12-27 | 0.37.0 | Revisão completa: base também nos subagentes (`subagent-start`), trava antes do relatório do `implementer` e com orçamento de tempo, revisor e pesquisador só leitura também no shell, `run-delivery` que retoma blocos prontos e para em `ready-for-evidence`; caminhos, nomes com acento, Windows e escrita em paralelo corrigidos nos scripts | Pedido do Vitor antes da entrega do DEV-1006 |
| 2026-12-28 | 0.38.0 | Descrições das skills com até 500 caracteres (35 mil → 19 mil), medidas com a nova avaliação de roteamento (`dev/evals/routing`); scripts e hooks maiores divididos em pastas por unidade, com as entradas nos mesmos caminhos; `onFailure: "block"` no write-guard de Edit, Write, MultiEdit e NotebookEdit (o do Bash fica sem); `engines` `>=2.1.295`; o lint das skills acusa valor de front matter sem aspas que o YAML estrito rejeita (`: `, ` #`, caractere indicador no início) | O que ficou para depois na 0.37.0, pedido do Vitor |
| 2026-12-28 | 0.39.0 | Trabalho pedido vai até o fim no mesmo turno (regra 7, trava de pronto que separa o que é do agente e o que é da pessoa); serve.mjs sobe e mantém playgrounds, Storybook e serviços para a revisão da pessoa (ui.services, needs, env); vídeo exigido para mudança visual, já que `evidence.video.enabled` é ligado por padrão, ou no-video.md com o motivo (a nota de pronto aponta esse arquivo); a nota de pronto volta só pelo que o pedido deve e só depois que a sessão agiu, separa pergunta de verdade (escolha, commit, push, PR, quebra, custo) de pedido de licença, e aceita `ready.mjs blocked`; full check com só falhas conhecidas conta como aprovado | Falhas na sessão de revisão do DEV-1006 |
| 2026-12-28 | 0.40.0 | Checagem cujo comando quebra (0xC0000005 e afins no Windows, SIGSEGV no Unix) roda mais uma vez e fica em `unstable.jsonl` (`unstable.mjs`, `checking-health`); qualquer outra saída continua reprovando | oxfmt 0.84.0 quebrando ao encerrar no Windows na sessão do DEV-1006 |
| 2026-12-29 | 0.41.0 | WSL: aviso de repositório em /mnt/c, worktree.portShift por distro (as distros dividem a rede), hook-portability.mjs acha hook de projeto que só roda num sistema, codegraph com .cmd reconhecido e o hook mantido levado ao settings.local.json na grafia da máquina | Sessão que instalou o plugin nas distros do WSL |
| 2026-12-29 | 0.42.0 | Full check proporcional ao que mudou: a passagem do branch vale para a árvore nova quando só mudaram caminhos que nenhuma checagem lê (lib/unchecked.mjs: .claude/, .codex/, .gemini/, .cursor/, .agents/, AGENTS.md, CLAUDE.md, .zero-friction/, paths.unchecked com "!" para tirar), roda só os itens dos apps, e2e e docs alterados mais os do topo, e nada numa árvore que já passou (--all força); a trava não roda de novo as checagens afetadas sobre o mesmo conteúdo; mudança só nesses caminhos não pede registros, evidência, teste manual nem rodada do revisor. Pastas de entrega fora da base com `deliveriesOnMerge: pipeline` (`strip-deliveries.mjs` no pipeline depois do merge, pergunta no setup). O agente acompanha o pipeline do PR que abriu (`pr-pipeline.mjs`, GitHub e Bitbucket) e corrige sozinho até duas rodadas, só no branch do PR, aplicando a sugestão do Self-Healing do Nx Cloud localmente (`nx-cloud apply-locally`, amend com um commit por branch); Self-Healing só sugerindo. `open-editor.mjs` abre o checkout no editor da pessoa quando ela pede (janela Remote - WSL a partir da distro) | Um amend do DEV-1006 que só tirou um hook do .claude/settings.json pediu de novo lint, build, testes e e2e; pedidos do Vitor em 29/12 sobre o pipeline do particles |
| 2026-12-29 | 0.43.0 | `open-editor.mjs` no WSL: acha a distro sem `WSL_DISTRO_NAME` (`wslpath -w /`) e a passa ao `code`, confere a extensão WSL do VS Code no Windows (sem ela não abre, saída 4; `--anyway` abre como pasta de rede) e só diz conectado quando aparece um processo novo do servidor do VS Code na distro (saída 5 quando não aparece) | Teste real: o VS Code abriu a pasta como caminho de rede, sem conexão, e o script disse que abriu a janela Remote - WSL |
| 2026-12-29 | 0.44.0 | `decided.mjs` busca por nome o que ADRs, specs, entregas, changelogs, backlog e commits recentes já dizem, e `asking-questions` roda antes de cada pergunta; visibilidade Java conta só o que o consumidor alcança e não pede de novo o que um ADR ou spec já decidiu | Pergunta sobre 20 nomes públicos do gravitons que a ADR 0046 já respondia |
| 2026-12-30 | 0.45.0 | Full check gravado para a árvore das mudanças não commitadas com tudo em stage (o commit ou amend feito delas já tem a passagem; o push confere a árvore do HEAD e nomeia o que falta pôr em stage, sem mandar commitar); passada cuja árvore mudou durante a execução fica para a árvore inicial e diz isso; num workspace Nx, depois de uma passagem, item `nx run-many` sem projetos roda como `nx affected` desde a árvore que passou (`fullCheckAffected: false` desliga); cada item mostra e guarda a duração e o resumo do cache do Nx; build que falha pula test, e2e, coverage e Storybook (`--keep-going` roda tudo); `.agents/` sai dos caminhos que nenhuma checagem lê; o delivering roda o full check uma vez, antes do push. Notas de um Stop numa mensagem só; passada com falha conhecida aceita gravada; cada entrega responde pelos próprios arquivos e item repetido entre entregas do branch não volta; revisão comparada por conteúdo (árvore no `Reviewed:`); `Manual test: done by` vale pelo roteiro; `Decided:` do plano decide visibilidade Java; `Tested by:`/`No own test:`, teste que importa, `.storybook/` e entradas do package.json na checagem de unidades; `sed -i` fora do checkout passa e o comando com `ZF_EDIT_REASON` é lintado depois; reuso só nas linhas da sessão; RTK não reescreve no modo auto; aviso de versão instalada mais nova que a carregada Princípios em `dev/PRINCIPLES.md` (só decisões de impacto chegam à pessoa; pesquisa antes de perguntar; passo padrão em script; parcimônia; velocidade; sem vai-e-vem; evoluir sem perder o foco), regra das atualizações do plugin (`.claude/CLAUDE.md`, `improving-friction`); push com pipeline de PR (`fullCheckBeforePush: "auto"`, padrão) pede só as checagens afetadas do branch, e o full check só para config do workspace, lockfile, CI, config de build, arquivo apagado ou projeto sem checagens afetadas; a trava e o `ready.mjs` seguem a mesma regra | Análise das sessões do particles de 28 e 29/12 (pipeline, WSL e revisão do DEV-1006): o full check rodou três vezes em mudanças em stage e de novo no push na mesma árvore; uma mudança visual pequena rodou os 9 itens; cinco stops seguidos sem mudança; 924 arquivos "depois da revisão"; 108 "sem teste" |
| 2026-12-30 | 0.46.0 | A trava de saída segura uma vez a pergunta cujos nomes em forma de código um ADR, spec ou linha `Decided:`/`Limits:` já registra; a mesma falha três vezes seguidas no branch manda pesquisar e registrar como limitação; a aparência de um componente pede um print, sem roteiro, vídeo nem servidores; ajuste de uma chave em arquivo do workspace continua pequeno; `fix-size.mjs` pula a segunda revisão da correção pequena; `push.mjs --squash` junta os commits do branch em `single` | `dev/PRINCIPLES.md`: pesquisa rígida antes de perguntar (1), sem vai-e-vem (5), mudança simples sai rápido (3, 4) e afrouxar o que segura sem precisar (6) |
| 2026-12-30 | 0.47.0 | A nota de entrega aberta só cobra a entrega que o trabalho da sessão alcança (plano editado, `run-delivery`, ou arquivo das linhas `Files:`) e só pelos arquivos que a sessão mudou, com as outras como uma linha de contexto; spec que cobre só arquivo compartilhado pede Histórico só quando a mudança nomeia o assunto; flags que desligam o cache do Nx repetidas ganham uma linha de contexto com a instrução que as pede (`cache-flags.mjs`); a checagem de tipos do Angular que lê templates é o `ngc` no tsconfig do build (`angular-typecheck.mjs`) | Sessões de 30/12 no particles (0.44.0 e 0.46.0): uma correção pequena cobrada por itens de outras entregas, a spec `dev-ports` sem porta mudada, `NX_NO_CLOUD=true` 192 vezes, e um type check sem template chamado de verificado; `dev/PRINCIPLES.md` 3, 4, 5 e 6 |
| 2026-12-30 | 0.48.0 | `plugin-sync.mjs` leva os registros do plugin do checkout principal e dos worktrees à versão mais nova (CLI no principal, registro apontado onde o CLI não alcança, backup, `--prune`); a nota de versão do Stop nomeia o script quando reiniciar não basta; pasta dos plugins segue `CLAUDE_CONFIG_DIR` | Registro do worktree DEV-1006 no WSL ficou em 0.44.0 com o principal em 0.47.0 |
| 2026-12-30 | 0.49.0 | `push.mjs --force`: o lease aceita o remoto buscado que o branch local já incorporou (no histórico, ou no reflog do branch: reset sobre o remoto e amend), para dois checkouts do mesmo branch (Windows e WSL) publicarem em sequência sem `git config` manual; um commit só buscado, onde o branch nunca esteve, segue recusado. A mensagem de push recusado diz como construir sobre o remoto. |
| 2026-12-31 | 0.50.0 | O `pr-pipeline.mjs` para, sem perguntar, os runs do mesmo branch de commits antigos que ainda rodam quando o commit novo já tem o seu (Bitbucket `stopPipeline`, GitHub `cancel`; nunca no branch base, run manual ou `custom`), e o que não consegue parar vira uma limitação; `--help` não roda script nenhum; a trava de worktree deixa escrever fora de qualquer checkout; o `records.mjs` de uma entrega lê as linhas de Histórico do branch inteiro; revisão sem árvore compara pelo reflog; o `full-check.mjs` usa o índice como está quando tudo está em stage e diz por que o git não escreveu a árvore; cena de vídeo com `mocks`; `bitbucket.mjs stop` e `tail`; tabela de ferramentas do MCP Atlassian por passo; registro com o nome em crase só bate em ADR que escreve o nome como código; com `deliveriesInGit`, evidência ignorada pelo git é apontada | Sessões "DEV-1006 PR e pipeline" e "Vídeos e registro da DEV-1006" (0.49.0, 30 e 31/12): a sessão perguntou três vezes se parava o pipeline 239, que rodou mais de uma hora; `push.mjs --help` fez o push; notas falsas de Histórico e de revisão (680 arquivos); gravadores próprios para simular o modelo `ui/open-page.mjs` abre a página no navegador padrão da pessoa (o do Windows, a partir do WSL) quando ela pede para ver, depois de fechar o navegador usado no teste, e o relato diz em qual navegador abriu. |
| 2027-01-01 | 0.51.0 | Setup em qualquer stack: `detect-context.mjs` lista as partes sem pacote (com as dimensões e os caveats conhecidos), protocolos, bancos, APIs de IA, conexões achadas e as que faltam; um `researcher` por parte escreve a skill do projeto com caveats e checagem de cada um, `paths` no frontmatter e casos de eval, e o código é conferido contra os caveats (vira backlog); pasta vazia pesquisa o objetivo e traz opções; três pacotes de domínio novos (acesso a banco, custo de operação, recursos de IA) e `designing-apis` com gRPC, WebSocket, SSE e filas; `implementer`, `implementing` e `reviewer` usam a seção Caveats; frontmatter pela [ADR 0001](adr/0001-frontmatter-fields.md) (`researcher` em Sonnet, `paths` nos pacotes de stack, `allowed-tools` nos scripts de leitura do setup e do health, lint das chaves); `check-stack-skills.mjs` confere o formato da skill que o setup escreve; `.gitignore`, `.worktreeinclude` e `.gitkeep` fora das checagens | Pedido do Vitor de 01/01: EDD do setup em linguagens e frameworks não listados, considerando desempenho, segurança, UI/UX, acessibilidade, custo, IA, conexões, banco, protocolos e caveats |
