import test from 'node:test';
import assert from 'node:assert/strict';
import { runLua } from './lua-runtime.mjs';

test('upstream DHCP hostnames resolve in the collector and reach online/offline snapshots', () => {
	const result = runLua(new URL('./backend_hostnames.lua', import.meta.url));
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.match(result.stdout, /online\/offline snapshots passed/);
});
