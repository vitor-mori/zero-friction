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
| Consentimento | Desligado por padrão. Só o arquivo de usuário liga (`telemetry.enabled: true`); o do projeto só desliga (`false`), e a config resolvida mostra isso; um arquivo de usuário dentro do próprio checkout em que se trabalha (por `ZF_CONFIG_HOME` apontado pelo projeto) não conta, e a pasta pessoal num repositório de dotfiles continua contando; `ZF_TELEMETRY=off` desliga num processo (CI, EDD do plugin). No setup, só um sim ao próprio item liga; o sim para tudo grava `false` | O arquivo do projeto é versionado: um colega que ligasse ligaria para todos que clonam. É escolha de cada pessoa, na máquina dela |
| O que conta | `crash` (script ou hook lançou erro não tratado: monitor de `uncaughtException` em `isMain` e `readInput`, que não muda como o processo termina), `usage` (script do plugin recusou como foi chamado, lido do `PostToolUseFailure` do Bash: só a primeira linha do erro e só quando o script roda sozinho no comando, porque outra linha ou outro programa encadeado traria saída do projeto), `gave-up` (trava de saída ou formato de relatório desistiu depois da última tentativa), `exit` (outro erro de script) | São falhas do plugin ou travas do fluxo. Bloqueio comum de trava não conta: é o plugin funcionando |
| O que vai | `crash` a partir de 1 sessão, `usage` e `gave-up` a partir de 2; `exit` nunca sai da máquina | Muitos scripts saem com erro de propósito (chave não achada, entrega não pronta); mandar isso seria ruído. `improving-friction` lê o `exit` local |
| Limpeza | Na gravação, não no envio: caminhos, links, e-mails, segredos (inclusive `DB_PASSWORD=…`, chaves privadas e tokens de Stripe, npm e Hugging Face), valores entre aspas, chaves de issue, hashes, números longos, palavras do projeto e da máquina (pasta, remoto, pacote, branch, usuário, host) e qualquer palavra fora do ASCII viram marcadores. Depois, toda palavra que o código do próprio plugin não usa vira `<w>` (`vocab.mjs`, montado por versão a partir de `scripts/`, `hooks/` e `workflows/`, mais as palavras de erro do Node e do git), e um caminho só fica quando é um arquivo do plugin. Erro de processo filho fica só com o programa e o código de saída. O formato do envio é fechado (`payload.mjs`): campos exatos, listas fechadas, fonte que é arquivo do plugin, assinatura que a limpeza deixa igual | Escolher o que fica em vez de tentar achar o que sai: o que sobra é por construção o texto do próprio plugin, que é público |
| Onde fica | `~/.zero-friction/telemetry/` (eventos por 90 dias, até 1 MB), comum a todos os projetos e agentes | `${CLAUDE_PLUGIN_DATA}` é só do Claude Code e some na desinstalação |
| Quando vai | No máximo uma tentativa por dia (também quando não há como mandar) e 5 grupos por envio, começada em segundo plano pelo `SessionStart` e pelo `SessionEnd` (processo destacado, o hook volta na hora; no Windows sem destacar, porque lá o processo destacado abre uma janela). Eventos com mais de 90 dias saem, e o que já foi relatado baixa junto, para a falha que volta contar como nova | Cabe no 1,5 segundo do `SessionEnd`; sessão na nuvem pode acabar sem `SessionEnd` |
| Como vai | `gh` que alcança o repositório (uma leitura do repositório; `gh auth status` chegou a dizer que um token válido não valia): comenta na issue aberta do mesmo grupo (marcador `zf-telemetry-<impressão>`, rótulo `telemetry`) ou abre uma; se a do grupo foi fechada, abre outra apontando para ela; se a busca falha, não abre nada. Com `telemetry.endpoint` (do arquivo de usuário ou, depois de implantado, do padrão do plugin), o intermediário faz o mesmo com o token dele (`via: auto` prefere o intermediário) | Fase 1 funciona hoje nos projetos do Vitor. Com o repositório público, qualquer `gh` autenticado abre issue, mas em nome da pessoa; o intermediário evita isso |
| Intermediário | Worker em `dev/telemetry-relay/` (testado contra um GitHub falso): refaz a checagem do formato com o vocabulário e a lista de arquivos da versão implantada (`build.mjs`), recalcula a impressão, cada relato julgado sozinho, um relato por grupo por dia, cerca de 10 issues novas e 50 comentários por dia no total (cobrados só do que chegou ao GitHub), limite opcional por endereço. Não implantado | Implantar pede conta na Cloudflare e um token do GitHub, passos do Vitor |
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
- Codex e Gemini CLI não têm `PostToolUseFailure`: lá só se gravam `crash` e `gave-up`. O envio roda no `SessionStart` dos dois (o Codex lê o `hooks.json`; a extensão do Gemini ganhou o hook).
- O intermediário confere contra o vocabulário da versão implantada: relato de uma versão mais nova que cite arquivo novo é recusado (um a um, os outros seguem) até a próxima implantação, que vai junto de cada release.
- O teto diário do intermediário é aproximado: o KV da Cloudflare é eventualmente consistente.
- O vocabulário inclui toda palavra do código do plugin, que é público; um nome que por acaso também é palavra do plugin passa.
- Hook que estoura o tempo limite não é visto (o processo é morto antes de gravar).
