# Campo de texto

Campo de entrada com rótulo acima, borda inferior e dica abaixo.

## Comportamento

- Rótulo acima do campo.
- Borda inferior de 1px com `--acme-color-neutral-400`.
- Dica (`hint`) abaixo do campo, cor `--acme-color-neutral-700`.

## API pública

- `@Input() label`, `value`, `hint`, `disabled`

## Termos

- hint: texto de ajuda abaixo do campo.

## Relacionadas

- components/select.md: mesma borda inferior

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-05-10 | Cor da dica para neutral-700 | contraste insuficiente | ACME-27 |
