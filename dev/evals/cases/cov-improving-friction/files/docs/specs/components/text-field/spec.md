# Campo de texto

Campo de entrada com rótulo acima, borda inferior e dica abaixo.

## Comportamento

- Rótulo acima do campo.
- Borda inferior de 1px com `--acme-color-neutral-400`.
- Dica (`hint`) abaixo do campo, cor `--acme-color-neutral-700`.

## API pública

- `@Input() label`, `value`, `hint`, `disabled`

## Termos

[glossary.md](glossary.md)

## Relacionadas

- components/select/spec.md: mesma borda inferior

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-05-10 | Cor da dica para neutral-700 | contraste insuficiente | ACME-27 |
| 2026-09-22 | `aria-label` no ícone de limpar | revisão apontou botão de ícone sem nome acessível | ACME-55 |
| 2026-10-30 | Foco visível no campo | revisão apontou anel de foco faltando | ACME-60 |
