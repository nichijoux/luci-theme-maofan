import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runLua } from './lua-runtime.mjs';

test('Lua 5.1 saves icon keys and preferences and decorates online/offline snapshots', () => {
	const result = runLua(new URL('./backend_icons.lua', import.meta.url), [], {
		cwd: fileURLToPath(new URL('../', import.meta.url))
	});
	assert.ifError(result.error);
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.match(result.stdout, /online\/offline snapshot metadata passed/);
});
