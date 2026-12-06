import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runLua } from './lua-runtime.mjs';

test('Lua 5.1 resolves upstream PTR/mDNS/NetBIOS names and inherits them in bypass snapshots', () => {
	const result = runLua(new URL('./upstream_names.test.lua', import.meta.url), [], {
		cwd: fileURLToPath(new URL('../', import.meta.url))
	});
	assert.ifError(result.error);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /upstream hostname resolution and bypass snapshot inheritance passed/);
});
