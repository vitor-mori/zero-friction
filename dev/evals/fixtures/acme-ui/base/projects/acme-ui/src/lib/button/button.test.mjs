import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./button.component.ts', import.meta.url), 'utf8');
test('button defaults to the primary kind', () => assert.match(src, /kind: ButtonKind = 'primary'/));
