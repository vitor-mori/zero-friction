# 0002 — Relato de falhas opt-in

- Data: 2027-01-01
- Status: aceita
- Versão: 0.52.0

## Contexto

O Vitor pediu (30/12 e 01/01) que os projetos que aceitarem coletem em silêncio as falhas e travas do fluxo, agrupem, limpem o que é do projeto e virem issues no repositório do zero-friction, sem aparecer no chat. O repositório vai ficar público para entrar no diretório oficial de plugins, então haverá quem use o plugin sem acesso de escrita a ele e sem `gh`.

Pesquisa (2027-01-01):

- **Eventos de hook do Claude Code** ([hooks](https://code.claude.com/docs/en/hooks.md)): `PostToolUseFailure` roda depois de uma ferramenta falhar, com `tool_name`, `tool_input`, `error` e `is_interrupt`, e não bloqueia. `SessionEnd` não bloqueia e todos os hooks dele dividem 1,5 segundo. `StopFailure` é erro de API (limite, cobrança), não do plugin. Hook de comando aceita `async: true`.
- **Aba de uso do diretório de plugins** ([resumo do portal](https://aicatchup.com/news/claude-plugin-directory-submission-portal), 26/09/2026): instalações por produto e versão, visitas à página, buscas, e "installs, versions, runs, and error rates". São números agregados; não dizem qual script ou hook falhou nem como. Por isso o relato não manda instalação, uso nem contagem de execuções: só a falha, com o que ajuda a corrigir.
- **OpenTelemetry do próprio Claude Code** (`CLAUDE_CODE_ENABLE_TELEMETRY`): manda métricas para o coletor de quem usa, não para o autor de um plugin.
- **Abrir issue sem conta:** o GitHub não aceita issue anônima; `repository_dispatch` e Discussions pedem token com escrita. Quem não tem conta só chega ao repositório por um intermediário que guarde o token.
- **Intermediário:** um Cloudflare Worker cabe no plano grátis (100 mil requisições por dia, KV incluído; [preços](https://developers.cloudflare.com/workers/platform/pricing/)); um GitHub App também precisaria de um servidor para guardar a chave privada e trocar por token, então não poupa hospedagem.

## Decisão

| Ponto | Decisão | Por quê |
|---|---|---|
| Consentimento | Desligado por padrão. Só o arquivo de usuário liga (`telemetry.enabled: true`); o do projeto só desliga (`false`); `ZF_TELEMETRY=off` desliga num processo (CI, EDD do plugin) | O arquivo do projeto é versionado: um colega que ligasse ligaria para todos que clonam. É escolha de cada pessoa, na máquina dela |
| O que conta | `crash` (script ou hook lançou erro não tratado: monitor de `uncaughtException` em `isMain` e `readInput`, que não muda como o processo termina), `usage` (script do plugin recusou como foi chamado, lido do `PostToolUseFailure` do Bash), `gave-up` (trava de saída ou formato de relatório desistiu depois da última tentativa), `exit` (outro erro de script) | São falhas do plugin ou travas do fluxo. Bloqueio comum de trava não conta: é o plugin funcionando |
| O que vai | `crash` a partir de 1 sessão, `usage` e `gave-up` a partir de 2; `exit` nunca sai da máquina | Muitos scripts saem com erro de propósito (chave não achada, entrega não pronta); mandar isso seria ruído. `improving-friction` lê o `exit` local |
| Limpeza | Na gravação, não no envio: caminhos, links, e-mails, segredos, valores entre aspas, chaves de issue, hashes, números longos, palavras do projeto e da máquina (pasta, remoto, pacote, branch, usuário, host) e qualquer palavra fora do ASCII viram marcadores. Só ficam frames de arquivos do plugin. O formato do envio é fechado (`payload.mjs`): campos exatos, listas fechadas, assinatura que a limpeza deixa igual | Remover em vez de escolher: o que sobra é o texto do próprio plugin, que é público |
| Onde fica | `~/.zero-friction/telemetry/` (eventos por 90 dias, até 1 MB), comum a todos os projetos e agentes | `${CLAUDE_PLUGIN_DATA}` é só do Claude Code e some na desinstalação |
| Quando vai | No máximo um envio por dia e 5 grupos por envio, começado em segundo plano pelo `SessionStart` e pelo `SessionEnd` (processo destacado, o hook volta na hora) | Cabe no 1,5 segundo do `SessionEnd`; sessão na nuvem pode acabar sem `SessionEnd` |
| Como vai | `gh` autenticado com acesso ao repositório: comenta na issue aberta do mesmo grupo (marcador `zf-telemetry-<impressão>`) ou abre uma; se a do grupo foi fechada, abre outra apontando para ela. Com `telemetry.endpoint`, o intermediário faz o mesmo com o token dele (`via: auto` prefere o intermediário) | Fase 1 funciona hoje nos projetos do Vitor. Com o repositório público, qualquer `gh` autenticado abre issue, mas em nome da pessoa; o intermediário evita isso |
| Intermediário | Worker em `dev/telemetry-relay/` (testado contra um GitHub falso): refaz a checagem do formato, recalcula a impressão, limita por endereço e por grupo por dia. Não implantado | Implantar pede conta na Cloudflare e um token do GitHub, passos do Vitor |
| No chat | Nada. Os hooks não escrevem nada; `telemetry.mjs status` e `preview` mostram o que há e o que iria | Pedido explícito, e o consentimento já foi dado ao ligar |

## Alternativas

- **Ligado por padrão, com opção de sair:** descartada. Mandar dados de quem não pediu, mesmo limpos, vai contra o consentimento e contra o que o diretório espera.
- **Link de issue preenchido para quem não tem `gh`:** descartado no envio automático, porque exige a pessoa clicar (aparece no chat). Continua em `send-feedback.mjs`, que é o envio com aprovação.
- **Sentry ou serviço parecido:** pede conta e manda pilha e ambiente por padrão; a limpeza ficaria fora do controle do plugin.
- **GitHub App:** precisaria de servidor para guardar a chave e trocar por token, o mesmo custo do Worker, com mais peças.
- **Revisar cada envio antes:** descartado por pedido ("sem aparecer no chat"); `preview` mostra o texto exato para quem quiser conferir.

## Limitações

- Sem o Worker implantado, quem não tem `gh` com acesso ao repositório só acumula na máquina. Com o repositório privado, isso vale para todos menos o Vitor.
- Pelo caminho `gh`, a issue sai na conta de quem usa. A descrição da opção e o setup dizem isso.
- Codex e Gemini CLI não têm `PostToolUseFailure`: lá só chegam `crash` e `gave-up`.
- Hook que estoura o tempo limite não é visto (o processo é morto antes de gravar).
- Nome de cliente ou produto escrito no meio de uma mensagem, sem aspas e que não seja nome de pasta, remoto, pacote ou branch, passa pela limpeza. As mensagens do plugin não costumam carregar texto livre do projeto fora de aspas ou caminhos, e o formato fechado barra o resto.
