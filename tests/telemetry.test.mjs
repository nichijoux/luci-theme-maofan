import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

for (const name of ['multi_network', 'device_accounting', 'wallpapers', 'stun_firewall',
	'static_ip', 'collector_cache', 'collector_policy', 'jobs', 'json_encode', 'hardware_ports']) {
	test(`Lua 5.1 telemetry: ${name}`, () => {
		const result = runLua(new URL(`./${name}.test.lua`, import.meta.url), [backend]);
		assert.ifError(result.error);
		assert.equal(result.status, 0, result.stdout + result.stderr);
	});
}
