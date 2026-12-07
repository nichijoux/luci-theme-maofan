import assert from 'node:assert/strict';
import test from 'node:test';
import { runLua } from './lua-runtime.mjs';

test('real Lua graph attribution prioritizes NAT clients and honors internal range boundaries', () => {
	const result = runLua(new URL('./connections_graph_directions.test.lua', import.meta.url));
	assert.ifError(result.error);
	assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
	assert.match(result.stdout, /NAT client precedence.*passed/);
});
