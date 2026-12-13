# Select

Lista de opções que abre a partir de um botão (o "gatilho") e permite escolher uma.

## Comportamento

- Seleção única; emite `valueChange` ao escolher.
- Com `clearable` e valor escolhido, mostra um botão de limpar.
- Gatilho com borda inferior de 1px com `--acme-color-neutral-400`, igual ao campo de texto.

## API pública

- `@Input() options: SelectOption[]`, `value`, `clearable`
- `@Output() valueChange`

## Termos

[glossary.md](glossary.md)

## Relacionadas

- components/text-field/spec.md: mesma borda inferior

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-11-20 | Entrada `clearable` | formulários de filtro precisam limpar a escolha | ACME-40 |
| 2026-11-27 | `aria-label` no botão de limpar | revisão apontou botão "×" sem nome acessível | ACME-63 |
| 2026-12-04 | Raio do gatilho 4px | ajuste visual pedido pelo design | ACME-66 |
