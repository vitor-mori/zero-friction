// dev/PRINCIPLES.md is the rule every change to the plugin is held against: it exists, and the places that change the
// plugin (the repo's CLAUDE.md, improving-friction, the spec) point to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN } from './helpers.mjs';

const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

test('PRINCIPLES.md holds the mantra, the principles and the checklist', () => {
  const p = read('dev/PRINCIPLES.md');
  assert.match(p, /## O mantra/);
  assert.match(p, /só decisões realmente importantes ou de impacto chegam à pessoa/i);
  for (const word of ['Pesquisa antes de perguntar', 'Passo padrão vira script', 'Parcimônia', 'Velocidade', 'Sem vai-e-vem', 'Evoluir sem perder o foco']) assert.ok(p.includes(word), word);
  assert.match(p, /## Checklist de cada mudança no plugin/);
  assert.match(p, /SPEC\.md#referência-problemas-que-o-desenho-resolve/, 'the original problems are linked, so they are not lost');
  assert.ok(read('dev/SPEC.md').includes('## Referência: problemas que o desenho resolve'));
  assert.ok(read('dev/SPEC.md').includes('**Proporcional ao que mudou.**'));
});

test('CLAUDE.md, improving-friction and the spec point to PRINCIPLES.md', () => {
  assert.match(read('.claude/CLAUDE.md'), /Every change to the plugin is held against dev\/PRINCIPLES\.md/);
  const skill = read('skills/improving-friction/SKILL.md');
  assert.match(skill, /dev\/PRINCIPLES\.md/);
  assert.match(skill, /## \d\. Hold each piece against the principles/, 'a required step');
  assert.match(skill, /principles line/, 'a line per piece in the report');
  const spec = read('dev/SPEC.md');
  assert.match(spec.split('## Estrutura do plugin')[0], /\[PRINCIPLES\.md\]\(PRINCIPLES\.md\)/, 'linked from the overview');
  assert.match(spec, /\| Princípios como regra das atualizações do plugin \(0\.45\.0\)/, 'a decision row');
});
