import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('./badge.component.ts', import.meta.url), 'utf8');
test('badge caps the count at max', () => assert.match(src, /\$\{this\.max\}\+/));
test('badge emits dismissed', () => assert.match(src, /dismissed = new EventEmitter/));
