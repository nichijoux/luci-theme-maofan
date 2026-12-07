import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

for (const name of ['network_features', 'board_info']) {
	test(`${name}: backend behavior under Lua 5.1`, () => {
		const result = runLua(new URL(`./${name}.test.lua`, import.meta.url), [backend]);
		assert.ifError(result.error);
		assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
		assert.match(result.stdout, /Lua 5.1:/);
	});
}
