import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runLua } from './lua-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const backend = fileURLToPath(new URL('../packages/maofan-data/root/usr/share/maofan/', import.meta.url));

function resolveShell() {
	if (process.platform !== 'win32') return 'sh';
	if (spawnSync('sh', ['-c', ':']).error === undefined) return 'sh';
	const candidates = [
		process.env.SH,
		'C:\\Program Files\\Git\\bin\\sh.exe',
		'C:\\Program Files\\Git\\usr\\bin\\sh.exe',
	];
	const gitProbe = spawnSync('where.exe', ['git'], { encoding: 'utf8' });
	if (gitProbe.status === 0) {
		const gitPath = gitProbe.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
		if (gitPath) {
			const gitRoot = dirname(dirname(gitPath));
			candidates.push(join(gitRoot, 'bin', 'sh.exe'), join(gitRoot, 'usr', 'bin', 'sh.exe'));
		}
	}
	return candidates.find(p => p && existsSync(p)) || 'sh';
}

const shBin = resolveShell();

test('rpcd/maofan list schema, maofan-run syntax and ACL permissions cover auto-update', () => {
	for (const rel of [
		'packages/maofan-data/root/usr/libexec/rpcd/maofan',
		'packages/maofan-data/root/usr/libexec/maofan-run',
		'install.sh'
	]) {
		const check = spawnSync(shBin, ['-n', join(root, rel)], { encoding: 'utf8' });
		assert.ifError(check.error);
		assert.equal(check.status, 0, `${rel}: ${check.stderr}`);
	}

	const listRes = spawnSync(shBin, [join(root, 'packages/maofan-data/root/usr/libexec/rpcd/maofan'), 'list'], {
		encoding: 'utf8'
	});
	assert.ifError(listRes.error);
	assert.equal(listRes.status, 0, listRes.stderr);
	const schema = JSON.parse(listRes.stdout);
	assert.deepEqual(schema.release_latest, {});
	assert.deepEqual(schema.update_status, {});
	assert.deepEqual(schema.update_start, { target_version: '' });

	const acl = JSON.parse(readFileSync(join(root, 'packages/luci-app-maofan/root/usr/share/rpcd/acl.d/luci-app-maofan.json'), 'utf8'));
	assert.ok(acl['luci-app-maofan'].read.ubus.maofan.includes('release_latest'));
	assert.ok(acl['luci-app-maofan'].read.ubus.maofan.includes('update_status'));
	assert.ok(!acl['luci-app-maofan'].write.ubus.maofan.includes('update_start'), 'update_start must be isolated in its own privileged ACL');
	assert.deepEqual(acl['luci-app-maofan-update'].write.ubus.maofan, ['update_start']);
});

test('self_update: real Lua 5.1 updater logic and security checks', () => {
	const result = runLua(new URL('./self_update.test.lua', import.meta.url), [backend]);
	assert.ifError(result.error);
	assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
