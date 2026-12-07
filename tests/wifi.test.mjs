import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

for (const [fixture, expected] of [
	['wifi.test.lua', /safe MLO detection, CLI parsers, injection defense and Wi-Fi cache dispatch passed/],
	['wifi_settings.test.lua', /Wi-Fi settings validation, partial request preservation and restart behavior passed/]
]) {
	test(`Lua 5.1 executes ${fixture} against production modules`, () => {
		const result = runLua(new URL(fixture, import.meta.url), [backend]);
		assert.ifError(result.error);
		assert.equal(result.status, 0, `${fixture}:\n${result.stdout}\n${result.stderr}`);
		assert.match(result.stdout, expected);
	});
}

test('Wi-Fi source modules remain bounded and the installed default is auto', () => {
	for (const name of ['clients.lua', 'wifi.lua', 'settings_save.lua']) {
		const bytes = readFileSync(new URL(`../packages/maofan-data/root/usr/share/maofan/${name}`, import.meta.url));
		assert.equal(bytes.includes(13), false, `${name} uses LF endings`);
		assert.ok(bytes.toString('utf8').split('\n').length <= 1200, `${name} stays within source size limit`);
	}
	const config = readFileSync(new URL('../packages/maofan-data/root/etc/config/maofan', import.meta.url), 'utf8');
	assert.match(config, /^\s*option wifi_query 'auto'$/m);
	const rpc = readFileSync(new URL('../packages/maofan-data/root/usr/libexec/rpcd/maofan', import.meta.url), 'utf8');
	assert.match(rpc, /"settings_save":\{[^\n]*"wifi_query":""/);
});
