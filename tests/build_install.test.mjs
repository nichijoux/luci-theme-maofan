import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const installer = readFileSync(join(root, 'install.sh'), 'utf8');
// Exercise the real installer functions without requiring root or touching the host router.
const functions = installer.slice(installer.indexOf('log()'), installer.indexOf('while [ "$#" -gt 0 ]; do'));
const packages = ['luci-theme-maofan', 'luci-app-maofan', 'maofan-data'];
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const posix = path => path.replaceAll('\\', '/');

function temporary(t) {
	const path = mkdtempSync(join(tmpdir(), 'maofan-build-install-'));
	t.after(() => rmSync(path, { recursive: true, force: true }));
	return path;
}
function ipk(directory, packageName, version, arch = 'all') {
	const name = `${packageName}_${version}_${arch}.ipk`;
	writeFileSync(join(directory, name), `fixture ${name}\n`);
	return name;
}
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
function shell(directory, body, themeOnly = 0) {
	const result = spawnSync(shBin, ['-s'], {
		input: `set -eu\nTMP_DIR=""\nTHEME_ONLY=${themeOnly}\n${functions}\n${body}\n`,
		encoding: 'utf8', env: { ...process.env, LOCAL_DIR: posix(directory) }
	});
	assert.ifError(result.error);
	return result;
}
function suite(directory, versions) {
	for (const packageName of packages) {
		for (const version of versions) ipk(directory, packageName, version);
	}
}

test('installer chooses numeric major/minor/patch/release versions, including r11 over r9', t => {
	const directory = temporary(t);
	suite(directory, ['1.3.4-r9', '1.3.4-r11', '1.3.3-r99', '1.2.99-r99']);
	let result = shell(directory, 'select_packages\nprintf "%s\\n" "$INSTALLED_VERSION"');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), '1.3.4-r11');
	suite(directory, ['1.10.0-r1', '2.0.0-r1', '2.0.10-r1', '2.0.9-r99']);
	result = shell(directory, 'select_packages\nprintf "%s\\n" "$INSTALLED_VERSION"');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), '2.0.10-r1');
});

test('installer refuses mismatched package versions and missing companions', t => {
	const directory = temporary(t);
	suite(directory, ['1.3.4-r9']);
	ipk(directory, packages[0], '1.3.4-r11');
	let result = shell(directory, 'select_packages');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /版本不一致/);
	rmSync(join(directory, `${packages[1]}_1.3.4-r9_all.ipk`));
	result = shell(directory, 'select_packages');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /缺少/);
});

test('installer rejects ambiguous highest versions and malformed filenames', t => {
	const directory = temporary(t);
	suite(directory, ['1.3.4-r11']);
	const duplicate = ipk(directory, packages[0], '1.3.4-r11', 'arm64');
	let result = shell(directory, 'select_packages');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Ambiguous/);
	rmSync(join(directory, duplicate));
	ipk(directory, packages[0], 'broken');
	result = shell(directory, 'select_packages');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Invalid package filename/);
});

test('theme-only installation selects its version without requiring companion packages', t => {
	const directory = temporary(t);
	ipk(directory, packages[0], '1.3.4-r11');
	const result = shell(directory, 'select_packages\nprintf "%s\\n" "$INSTALLED_VERSION"', 1);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), '1.3.4-r11');
});

test('installer validates selected checksums, rejecting tampering, missing and duplicate entries', t => {
	const directory = temporary(t);
	suite(directory, ['1.3.4-r11']);
	const manifest = packages.map(name => {
		const filename = `${name}_1.3.4-r11_all.ipk`;
		const hash = createHash('sha256').update(readFileSync(join(directory, filename))).digest('hex');
		return `${hash}  ${filename}\n`;
	});
	const run = () => shell(directory, 'select_packages\nverify_checksums "$PKG_THEME" "$PKG_APP" "$PKG_DATA"');
	assert.equal(run().status, 0, 'manifest is optional');
	writeFileSync(join(directory, 'SHA256SUMS'), manifest.join(''));
	assert.equal(run().status, 0);
	writeFileSync(join(directory, 'SHA256SUMS'), manifest.slice(1).join(''));
	assert.notEqual(run().status, 0, 'missing selected package checksum');
	writeFileSync(join(directory, 'SHA256SUMS'), manifest.join('') + manifest[0]);
	assert.notEqual(run().status, 0, 'duplicate selected package checksum');
	writeFileSync(join(directory, 'SHA256SUMS'), manifest.join(''));
	writeFileSync(join(directory, `${packages[0]}_1.3.4-r11_all.ipk`), 'tampered');
	const result = run();
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /SHA256 校验失败/);
});

function buildFixture(t) {
	const directory = temporary(t);
	mkdirSync(join(directory, 'scripts'));
	copyFileSync(join(root, 'scripts/build-ipk.py'), join(directory, 'scripts/build-ipk.py'));
	for (const name of packages) {
		mkdirSync(join(directory, 'packages', name), { recursive: true });
		writeFileSync(join(directory, 'packages', name, 'Makefile'), 'PKG_VERSION:=9.8.7\nPKG_RELEASE:=23\n');
	}
	for (const [directoryName, filenames] of Object.entries({
		'luci-theme-maofan/src/cascade': ['01.css'],
		'luci-theme-maofan/src/theme': ['01.js'],
		'luci-theme-maofan/src/theme-pages': ['crontab-parser.js', 'crontab-ui.js', 'firewall-status.js', 'routes-processes.js', 'package-upload.js'],
		'luci-app-maofan/src/dashboard': ['01.css']
	})) {
		const target = join(directory, 'packages', directoryName);
		mkdirSync(target, { recursive: true });
		for (const filename of filenames) {
			const body = filename.endsWith('.css')
				? `/* ${filename} */\r\n.box { width: calc(100% - 12px); color: red; }\r\n`
				: `/* ${filename} */\r\nvar _${filename.replace(/[^a-z0-9]/gi, '_')} = 1;\r\n`;
			writeFileSync(join(target, filename), body);
		}
	}
	writeFileSync(join(directory, 'LICENSE'), 'Apache-2.0 Fixture\r\n');
	writeFileSync(join(directory, 'NOTICE'), 'Notice Fixture\r\n');
	writeFileSync(join(directory, 'install.sh'), '#!/bin/sh\r\nexit 0\r\n');
	return directory;
}
function build(directory, out, epoch = '1700000000', extraArgs = []) {
	const result = spawnSync(python, ['scripts/build-ipk.py', '--out', out, ...extraArgs], {
		cwd: directory, encoding: 'utf8', env: { ...process.env, SOURCE_DATE_EPOCH: epoch }
	});
	assert.ifError(result.error);
	return result;
}

test('a mixed output directory retains unrelated packages and a failed build leaves the prior release intact', t => {
	const directory = buildFixture(t);
	const out = join(directory, 'out');
	mkdirSync(out);
	const other = ipk(out, 'third-party', '2.0.0-r1');
	const old = ipk(out, 'maofan-data', '1.2.3-r1');
	const original = readFileSync(join(out, other));
	assert.equal(build(directory, 'out').status, 0);
	assert.deepEqual(readFileSync(join(out, other)), original);
	assert.equal(existsSync(join(out, old)), false);
	const manifest = readFileSync(join(out, 'SHA256SUMS'), 'utf8');
	assert.equal(manifest.trim().split('\n').length, 3);
	assert.ok(!manifest.includes(other));
	const files = new Map(readdirSync(out).map(name => [name, readFileSync(join(out, name))]));
	rmSync(join(directory, 'packages/luci-theme-maofan/src/theme-pages/crontab-ui.js'));
	assert.notEqual(build(directory, 'out').status, 0);
	assert.deepEqual(readdirSync(out), [...files.keys()]);
	for (const [name, bytes] of files) assert.deepEqual(readFileSync(join(out, name)), bytes);
});

test('builder reads Makefile versions and produces byte-identical archives in separate output directories', t => {
	const directory = buildFixture(t);
	for (const out of ['first', 'second']) {
		const result = build(directory, out);
		assert.equal(result.status, 0, result.stderr);
		utimesSync(join(directory, 'packages/luci-theme-maofan/src/theme/01.js'), new Date(), new Date());
	}
	const names = readdirSync(join(directory, 'first'));
	assert.equal(names.length, 4);
	for (const name of names) {
		assert.deepEqual(readFileSync(join(directory, 'first', name)), readFileSync(join(directory, 'second', name)), name);
		if (name.endsWith('.ipk')) assert.match(name, /_9\.8\.7-r23_all\.ipk$/);
	}
	assert.ok(!readdirSync(directory).includes('dist'));
	const result = spawnSync(python, ['-c', `
import io, pathlib, tarfile
p = next(pathlib.Path('first').glob('luci-theme*.ipk'))
raw = p.read_bytes()
assert int.from_bytes(raw[4:8], 'little') == 1700000000
with tarfile.open(fileobj=io.BytesIO(raw)) as outer:
    assert all(m.mtime == 1700000000 for m in outer)
    for name in ('./control.tar.gz', './data.tar.gz'):
        compressed = outer.extractfile(name).read()
        assert int.from_bytes(compressed[4:8], 'little') == 1700000000
        with tarfile.open(fileobj=io.BytesIO(compressed)) as inner:
            assert all(m.mtime == 1700000000 for m in inner)
            if name == './data.tar.gz':
                content = inner.extractfile('./www/luci-static/maofan/pages/crontab.js').read()
                assert content == b'(function(){"use strict";var _crontab_parser_js=1;var _crontab_ui_js=1;})();\\n', content
                css = inner.extractfile('./www/luci-static/maofan/cascade.css').read()
                assert css == b'.box{width:calc(100% - 12px);color:red}\\n', css
                assert inner.extractfile('./usr/share/doc/luci-theme-maofan/LICENSE').read() == b'Apache-2.0 Fixture\\n'
                assert inner.extractfile('./usr/share/doc/luci-theme-maofan/NOTICE').read() == b'Notice Fixture\\n'
`], { cwd: directory, encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
});

test('builder supports --bundle, --no-minify, and preserves tricky CSS/JS syntax', t => {
	const directory = buildFixture(t);
	for (const out of ['bundle-a', 'bundle-b']) {
		const res = build(directory, out, '1700000000', ['--bundle']);
		assert.equal(res.status, 0, res.stderr);
	}
	assert.deepEqual(
		readFileSync(join(directory, 'bundle-a/maofan_9.8.7-r23_all-bundle.tar.gz')),
		readFileSync(join(directory, 'bundle-b/maofan_9.8.7-r23_all-bundle.tar.gz')),
		'bundle tar.gz must be byte-reproducible'
	);
	const noMin = build(directory, 'raw-out', '1700000000', ['--no-minify']);
	assert.equal(noMin.status, 0, noMin.stderr);
	const verify = spawnSync(python, ['-c', `
import importlib.util, pathlib, tarfile
spec = importlib.util.spec_from_file_location('maofan_build', 'scripts/build-ipk.py')
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)

with tarfile.open('bundle-a/maofan_9.8.7-r23_all-bundle.tar.gz') as tf:
    names = sorted(m.name for m in tf.getmembers() if m.isfile())
    assert names == [
        'maofan-9.8.7-r23/LICENSE',
        'maofan-9.8.7-r23/NOTICE',
        'maofan-9.8.7-r23/SHA256SUMS',
        'maofan-9.8.7-r23/install.sh',
        'maofan-9.8.7-r23/luci-app-maofan_9.8.7-r23_all.ipk',
        'maofan-9.8.7-r23/luci-theme-maofan_9.8.7-r23_all.ipk',
        'maofan-9.8.7-r23/maofan-data_9.8.7-r23_all.ipk',
    ], names
    assert tf.getmember('maofan-9.8.7-r23/install.sh').mode == 0o755
    assert b'\\r\\n' not in tf.extractfile('maofan-9.8.7-r23/install.sh').read()

with tarfile.open('raw-out/luci-theme-maofan_9.8.7-r23_all.ipk') as outer:
    with tarfile.open(fileobj=outer.extractfile('./data.tar.gz')) as inner:
        raw_css = inner.extractfile('./www/luci-static/maofan/cascade.css').read()
        assert b'/* 01.css */' in raw_css

css_in = '''
/*! Keep header */
/* strip comment */
@media screen and (max-width: 768px) {
  .parent :hover > .child {
    width: calc(100% - 12px + 2px);
    content: "/* keep */";
    background: url("data:image/svg+xml,<svg/>") no-repeat;
    transform: translateX(0) scale(1);
  }
}
'''
css_out = b.minify_css(css_in)
assert '/*! Keep header */' in css_out
assert 'strip comment' not in css_out
assert '@media screen and (max-width:768px)' in css_out
assert '.parent :hover>.child{' in css_out
assert 'calc(100% - 12px + 2px)' in css_out
assert 'content:"/* keep */"' in css_out
assert 'url("data:image/svg+xml,<svg/>") no-repeat' in css_out
assert 'translateX(0) scale(1)' in css_out

js_in = """'use strict';
'require baseclass';
'require maofan.core as core';

// strip line comment
function demo(x) {
  /* strip block comment */
  if (x) /foo\\/bar/g.test('a // b');
  var tpl = \`line1
\${x + +1} and \${x ? .5 : 0}\`;
  var num = 1 .toString();
  var div = (10 + 2) / 3;
  return
  div;
}
"""
js_out = b.minify_js(js_in)
lines = js_out.splitlines()
assert lines[0] == "'use strict';"
assert lines[1] == "'require baseclass';"
assert lines[2] == "'require maofan.core as core';"
assert 'strip line' not in js_out and 'strip block' not in js_out
assert "/foo\\/bar/g.test('a // b')" in js_out
assert 'line1\\n' in js_out
assert 'x+ +1' in js_out
assert 'x? .5:0' in js_out
assert '1 .toString()' in js_out
assert 'return\\ndiv;' in js_out
print(js_out)
`], { cwd: directory, encoding: 'utf8' });
	assert.equal(verify.status, 0, verify.stderr);
	const syntaxCheck = spawnSync(process.execPath, ['--check'], { input: verify.stdout, encoding: 'utf8' });
	assert.equal(syntaxCheck.status, 0, syntaxCheck.stderr);
});

test('builder refuses Makefile version drift and invalid SOURCE_DATE_EPOCH', t => {
	const directory = buildFixture(t);
	writeFileSync(join(directory, 'packages/maofan-data/Makefile'), 'PKG_VERSION:=9.8.7\nPKG_RELEASE:=24\n');
	let result = build(directory, 'output');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Package versions differ/);
	assert.ok(!readdirSync(directory).includes('output'));
	result = build(directory, 'output', 'invalid');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /SOURCE_DATE_EPOCH/);
});

test('SDK and Python postinst reload rpcd when graph/OUI parameters or reverse DNS service are missing', t => {
	const directory = buildFixture(t);
	const result = build(directory, 'output');
	assert.equal(result.status, 0, result.stderr);
	const archive = spawnSync(python, ['-c', `
import pathlib, tarfile
p = next(pathlib.Path('output').glob('maofan-data_*.ipk'))
with tarfile.open(p) as outer:
    with tarfile.open(fileobj=outer.extractfile('./control.tar.gz')) as control:
        print(control.extractfile('./postinst').read().decode('utf-8'))
`], { cwd: directory, encoding: 'utf8' });
	assert.equal(archive.status, 0, archive.stderr);
	const makefile = readFileSync(join(root, 'packages/maofan-data/Makefile'), 'utf8');
	const sdk = makefile.split('define Package/maofan-data/postinst\n')[1].split('endef')[0].replaceAll('$$', '$');
	for (const [name, script] of [['SDK', sdk], ['Python', archive.stdout]]) {
		const safe = script
			.replaceAll('/etc/init.d/rpcd reload', 'printf "rpcd-reload\\n"')
			.replaceAll('/etc/init.d/maofan-collector enable', ':')
			.replaceAll('/etc/init.d/maofan-collector restart', ':')
			.replaceAll('>/dev/null 2>&1', '');
		assert.doesNotMatch(safe, /\/etc\/init\.d\//, 'test must never run host init scripts');
		for (const [schema, rrdns, reload] of [
			['{"network_save":{}}', 'network.rrdns', true],
			['{"settings_save":{"oui_icons":"Boolean"}}', 'network.rrdns', true],
			['', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"}}', '', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"},"connections":{"graph":"String"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"},"connections":{"graph":"String","scope":"String"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"},"connections":{"graph":"String","target":"String"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean"},"connections":{"graph":"String","scope":"String","target":"String"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean","wifi_query":"String"},"connections":{"graph":"String","scope":"String","target":"String"}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean","wifi_query":"String"},"connections":{"graph":"String","scope":"String","target":"String"},"update_start":{}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean","wifi_query":"String"},"connections":{"graph":"String","scope":"String","target":"String"},"update_start":{},"update_status":{}}', 'network.rrdns', true],
			['{"network_save":{},"settings_save":{"oui_icons":"Boolean","wifi_query":"String"},"connections":{"graph":"String","scope":"String","target":"String"},"update_start":{},"update_status":{},"release_latest":{}}', 'network.rrdns', false]
		]) {
			const check = spawnSync(shBin, ['-s'], {
				input: `IPKG_INSTROOT=''\nubus() { if [ "$1" = list ] && [ "$2" = network.rrdns ]; then printf '%s' "$MAOFAN_RRDNS"; else printf '%s' "$MAOFAN_SCHEMA"; fi; }\n${safe}`,
				encoding: 'utf8', env: { ...process.env, MAOFAN_SCHEMA: schema, MAOFAN_RRDNS: rrdns }
			});
			assert.equal(check.status, 0, `${name}: ${check.stderr}`);
			assert.equal(check.stdout.includes('rpcd-reload'), reload, `${name}: ${schema}`);
		}
		for (const [currentUrl, shouldMigrate] of [
			['', true],
			['https://mao.fan/openwrt/theme/latest.json', true],
			['https://api.github.com/repos/huladabang/luci-theme-maofan/releases/latest', true],
			['https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest', true],
			['https://github.com/nichijoux/luci-theme-maofan/releases/latest', false],
			['https://mirror.example.com/custom/latest.json', false]
		]) {
			const mig = spawnSync(shBin, ['-s'], {
				input: `IPKG_INSTROOT=''\nuci() { if [ "$1" = -q ] && [ "$2" = get ]; then printf '%s' "$MAOFAN_CUR_UPD"; elif [ "$1" = set ]; then printf 'uci-set:%s\\n' "$2"; elif [ "$1" = commit ]; then printf 'uci-commit:%s\\n' "$2"; fi; }\nubus() { if [ "$1" = list ] && [ "$2" = network.rrdns ]; then printf 'network.rrdns'; else printf '{"network_save":{},"settings_save":{"oui_icons":"Boolean","wifi_query":"String"},"connections":{"graph":"String","scope":"String","target":"String"},"update_start":{},"update_status":{},"release_latest":{}}'; fi; }\n${safe}`,
				encoding: 'utf8', env: { ...process.env, MAOFAN_CUR_UPD: currentUrl }
			});
			assert.equal(mig.status, 0, `${name} migrate ${currentUrl}: ${mig.stderr}`);
			assert.equal(
				mig.stdout.includes('uci-set:maofan.main.update_url=https://github.com/nichijoux/luci-theme-maofan/releases/latest'),
				shouldMigrate,
				`${name}: ${currentUrl}`
			);
		}
	}
});
