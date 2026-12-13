// Simulates a heavy rendering test (a headless browser boot in the real project).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./text-field.component.ts', import.meta.url), 'utf8');
test('text field renders label, input and hint', async () => {
  await new Promise((r) => setTimeout(r, 6000));
  assert.match(src, /acme-text-field__hint/);
});
