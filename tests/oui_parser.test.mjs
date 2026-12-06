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
	assert.equal(result.status, 0, `Lua OUI ${mode} failed:\n${result.stdout}\n${result.stderr}`);
	return result.stdout;
}

function temporary(run) {
	const cache = mkdtempSync(path.join(tmpdir(), 'maofan-oui-test-'));
	try { run(cache); } finally { rmSync(cache, { recursive: true, force: true }); }
}

test('OUI parser executes Lua 5.1 format, security, availability and cache cases', () => {
	temporary(cache => {
		const output = execute(cache);
		assert.match(output, /OUI parser: \d+ tests passed/);
		process.stdout.write(output);
	});
});

test('OUI cache is reused by a separate Lua process', () => {
	temporary(cache => {
		assert.match(execute(cache, 'cache-write'), /disk cache created/);
		assert.match(execute(cache, 'cache-read'), /disk cache reused in a fresh Lua process/);
	});
});

test('absent OUI directory and config are cached across Lua processes', () => {
	temporary(cache => {
		assert.match(execute(cache, 'absent-write'), /absent cache created/);
		assert.match(execute(cache, 'absent-read'), /absent cache reused in a fresh Lua process/);
	});
});

test('OUI module and Lua fixture have LF endings and stay below 1200 lines', () => {
	for (const file of [new URL('../packages/maofan-data/root/usr/share/maofan/oui.lua', import.meta.url), fixture]) {
		const bytes = readFileSync(file);
		assert.equal(bytes.includes(13), false, `${file.pathname} must use LF`);
		assert.ok(bytes.toString('utf8').split('\n').length <= 1200, `${file.pathname} exceeds the line limit`);
	}
});
