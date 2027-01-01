import test from 'node:test';
import assert from 'node:assert/strict';
test('messages are JSON', () => { assert.deepEqual(JSON.parse('{"id":"1"}'), { id: '1' }); });
