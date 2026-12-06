import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const fixture = new URL('./oui_parser.test.lua', import.meta.url);
const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

function execute(cache, mode = 'suite') {
	const result = runLua(fixture, [backend, cache, mode]);
	assert.ifError(result.error);
	assert.equal(result.status, 0, `Lua OUI ${mode}:\n${result.stdout}\n${result.stderr}`);
	return result.stdout;
}
function temporary(run) {
	const cache = mkdtempSync(path.join(tmpdir(), 'maofan-oui-test-'));
	try { run(cache); } finally { rmSync(cache, { recursive: true, force: true }); }
}

test('real Lua 5.1 parses OUI formats, bounds work and rejects unsafe resources', () => {
	temporary(cache => {
		const output = execute(cache);
		assert.match(output, /OUI parser: 24 tests passed/);
		process.stdout.write(output);
	});
});

test('positive OUI cache survives a fresh Lua process', () => {
	temporary(cache => {
		assert.match(execute(cache, 'cache-write'), /disk cache created/);
		assert.match(execute(cache, 'cache-read'), /disk cache reused across processes/);
	});
});

test('missing OUI directory negative cache survives a fresh Lua process', () => {
	temporary(cache => {
		assert.match(execute(cache, 'absent-write'), /negative cache created/);
		assert.match(execute(cache, 'absent-read'), /negative cache reused across processes/);
	});
});

test('new OUI module and fixtures retain LF and bounded source size', () => {
	for (const file of [new URL('../packages/maofan-data/root/usr/share/maofan/oui.lua', import.meta.url), fixture]) {
		const bytes = readFileSync(file);
		assert.equal(bytes.includes(13), false);
		assert.ok(bytes.toString('utf8').split('\n').length <= 1200);
	}
});
