import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const fixture = new URL('./conntrack_accounting.test.lua', import.meta.url);
const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

test('conntrack fallback attributes original/reply tuples to client upload and download', () => {
	const result = runLua(fixture, [backend]);
	assert.ifError(result.error);
	assert.equal(result.status, 0, `Lua 5.1 conntrack tests:\n${result.stdout}\n${result.stderr}`);
	assert.match(result.stdout, /conntrack tuple attribution, transparent-proxy directions/);
});

test('conntrack accounting remains Lua 5.1 compatible and bounded', () => {
	for (const path of [fixture, new URL('../packages/maofan-data/root/usr/share/maofan/conntrack_accounting.lua', import.meta.url),
		new URL('../packages/maofan-data/root/usr/share/maofan/collector.lua', import.meta.url)]) {
		const bytes = readFileSync(path);
		assert.equal(bytes.includes(13), false, `${path} uses LF endings`);
		assert.ok(bytes.toString('utf8').split('\n').length <= 1200, `${path} remains below the source-size limit`);
	}
});
