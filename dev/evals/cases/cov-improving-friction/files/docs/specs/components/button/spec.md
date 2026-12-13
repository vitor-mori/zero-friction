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

[glossary.md](glossary.md)

## Relacionadas

- foundations/color/spec.md: tokens de cor

## Divergências do DS

| O que difere | Por quê | Desde |
|---|---|---|

## Histórico

| Data | Mudança | Motivo | Issue |
|---|---|---|---|
| 2026-03-02 | Estilo ghost | páginas de marketing precisam de um botão discreto | ACME-12 |
| 2026-06-02 | `type` renomeado para `kind` | conflitava com o atributo nativo do botão | ACME-31 |
| 2026-08-14 | `aria-label` no botão só com ícone | revisão apontou botão sem nome acessível | ACME-52 |
| 2026-10-03 | Foco visível no ghost | revisão apontou anel de foco faltando no ghost | ACME-58 |
