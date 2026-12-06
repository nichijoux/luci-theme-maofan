import assert from 'node:assert/strict';
import test from 'node:test';
import { runLua } from './lua-runtime.mjs';

for (const mode of ['save', 'snapshot']) {
	test(`real Lua 5.1 executes backend icon ${mode} regressions`, () => {
		const result = runLua(new URL('./backend_icons.lua', import.meta.url), [mode]);
		assert.ifError(result.error);
		assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
		assert.match(result.stdout, /Lua 5.1: .*passed/);
	});
}
