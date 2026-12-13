# DLV-7 Outline nos campos

Specs: components/text-field, components/select

## Blocks

### text-field
Files: projects/acme-ui/src/lib/text-field/*
Interfaces: none
Depends on: none

- [x] borda em volta de 1px neutral-400 (check: story Complete)

### select
Files: projects/acme-ui/src/lib/select/*
Interfaces: none
Depends on: none

- [ ] borda em volta de 1px neutral-400 no gatilho (check: story Complete)

## State (updated at every stop)

Summary: Campo de texto pronto com a borda em volta. Select parado esperando a decisão do raio.
Pending decisions: 1. Raio da borda do select: 4px ou 6px? Recomendo 4px (--acme-radius-sm), igual ao campo de texto.
Next step: perguntar o raio e relançar o bloco select.
