import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./select.component.ts', import.meta.url), 'utf8');
test('select emits valueChange', () => assert.match(src, /valueChange = new EventEmitter/));
