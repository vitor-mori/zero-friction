import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./text-field.component.ts', import.meta.url), 'utf8');
test('text field has a label input', () => assert.match(src, /@Input\(\) label/));
