# Botão

Botão de ação com dois estilos visuais (`kind`). Usado em todos os apps da Acme.

## Comportamento

- `kind` aceita `primary` (padrão) e `ghost`.
- Desabilitado não emite clique.
- Fundo do `primary` usa o token `--acme-color-primary-500`.

## API pública

- `@Input() kind: 'primary' | 'ghost' = 'primary'`
- `@Input() disabled = false`

## Termos

- kind: o estilo visual do botão (primary, ghost).

## Relacionadas

- foundations/color.md: tokens de cor

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-03-02 | Estilo ghost | páginas de marketing precisam de um botão discreto | ACME-12 |
| 2026-06-02 | `type` renomeado para `kind` | conflitava com o atributo nativo do botão | ACME-31 |
