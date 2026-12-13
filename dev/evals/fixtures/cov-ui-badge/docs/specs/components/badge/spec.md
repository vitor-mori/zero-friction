# Badge

Rótulo curto que marca um estado ou uma contagem (por exemplo, "Novo" ou "3 pendentes").

## Comportamento

- Tons `neutral` (padrão), `primary` e `danger`; só a cor muda entre eles.
- Com `count`, mostra o número ao lado do texto; acima de `max` (padrão 99) mostra `99+`.
- Com `dismissible`, mostra um botão "Remover" (×) que emite `dismissed`; quem usa decide se some.

## API pública

- `@Input() tone: BadgeTone` (`'neutral' | 'primary' | 'danger'`), `count: number | null`, `max`, `dismissible`
- `@Output() dismissed`

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-12-10 | Componente criado | filtros e listas precisam marcar estado e contagem | ACME-77 |
