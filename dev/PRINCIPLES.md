# Princípios do zero-friction

Regra para toda mudança no plugin. Antes de juntar uma peça, uma checagem, uma pergunta ou um passo, a mudança é medida contra esta página. Quem escreveu o pedido original foi o Vitor; as frases entre aspas são dele.

## O mantra

Pessoas gastam a maior parte da energia tomando decisões. Com IA, "é basicamente só o que nós humanos fazemos", porque a IA precisa ser guiada em tudo. Mas "hoje já dá pra ter um setup onde vocês se viram na maior parte".

Então: **só decisões realmente importantes ou de impacto chegam à pessoa. O resto a IA resolve**, com o plugin ajudando a resolver bem e rápido.

## Os princípios

1. **Pesquisa antes de perguntar ou decidir.** Antes de levar uma pergunta ou decidir algo, a IA procura o que já foi registrado e decidido: ADRs, specs, planos, commits, entregas (`scripts/docs/decided.mjs`), e a web quando a resposta está fora do projeto. Esta parte é rígida: perguntar o que já está registrado, ou refazer o que outra sessão já fez, é falha do fluxo. Quando a pergunta chega, chega com o briefing pronto (o que foi achado, as opções, a recomendação), para que a pessoa "não precise pensar em tudo".
2. **Passo padrão vira script.** O que tem padrão roda num script, sem gastar token nem depender de a IA pensar para executar ("deixar passos padrões em scripts para evitar gastar token a toa além de acelerar").
3. **Parcimônia.** A IA infere o que verificar e testar a partir do que mudou, das regras e do que já foi feito. O plugin ajuda essa inferência (diz o que a mudança alcança, o que já passou, o que falta) em vez de impor trava fixa. Rígido só onde compensa: se algo foi registrado, decidido ou já passou. "Tudo deveria ser flexível, mas a IA devia ter a capacidade de inferir o que ela tem que verificar e o que não precisa."
4. **Velocidade.** Mudança simples sai rápido. "Se uma alteração como colocar um max-width numa árvore demora uma hora pra sair porque várias verificações que não precisam ser feitas, são feitas", é falha do fluxo, não excesso de cuidado.
5. **Sem vai-e-vem.** Não corrigir a mesma coisa várias vezes dizendo "agora funciona". O que não dá para alcançar depois de tentar de verdade e pesquisar é relatado como limitação, com o que foi tentado, para a pessoa decidir. Bater na mesma tecla passa a sensação de "ser o funcionário que nunca resolve o problema mas tá sempre prometendo".
6. **Evoluir sem perder o foco.** Melhorar também é tirar ou afrouxar o que segura sem precisar, não só acrescentar. Estes princípios e os da criação do plugin não se perdem conforme ele cresce: os problemas da [tabela de referência da spec](SPEC.md#referência-problemas-que-o-desenho-resolve) ("5 minutos virando 3 horas", perguntas que não precisam ser feitas, suíte inteira a cada entrega) e o item "Proporcional ao que mudou" da [visão geral](SPEC.md#visão-geral).

## Checklist de cada mudança no plugin

Respondida para cada mudança, numa linha no relatório (`improving-friction`, passo 4) e no motivo da linha do Histórico:

- **Princípio:** a qual dos seis ela serve?
- **Custo para a pessoa:** acrescenta trava, pergunta ou passo que chega à pessoa? Se sim, ele se paga (uma decisão de impacto, um erro que custaria mais caro)?
- **Script:** algo que a IA faz pensando poderia rodar num script?
- **Tirar ou afrouxar:** ela tira ou afrouxa algo que segurava sem precisar? Se só acrescenta, há algo para tirar junto?
- **Limitação:** o que ficou fora de alcance, e como é relatado para a pessoa?
