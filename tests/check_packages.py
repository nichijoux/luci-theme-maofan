from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import re
import subprocess
import tarfile
import tempfile


def load_builder(root):
	spec = importlib.util.spec_from_file_location('maofan_build', root / 'scripts/build-ipk.py')
	builder = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(builder)
	return builder


def makefile_version(root, package):
	text = (root / 'packages' / package / 'Makefile').read_text(encoding='utf-8')
	values = []
	for key, pattern in [('PKG_VERSION', r'[0-9]+\.[0-9]+\.[0-9]+'), ('PKG_RELEASE', r'[0-9]+')]:
		matches = re.findall(r'^' + key + r'\s*:?=\s*([^\s#]+)\s*(?:#.*)?$', text, re.M)
		assert len(matches) == 1 and re.fullmatch(pattern, matches[0]), (package, key)
		values.append(matches[0])
	return f'{values[0]}-r{values[1]}'


def check_bundle(root, dist_dir, version, ipks, checksum_bytes):
	bundle_path = dist_dir / f'maofan_{version}_all-bundle.tar.gz'
	assert bundle_path.is_file(), f'Missing bundle archive: {bundle_path.name}'
	prefix = f'maofan-{version}/'
	expected_files = {
		prefix + pkg.name: (pkg.read_bytes(), 0o644) for pkg in ipks
	}
	expected_files[prefix + 'SHA256SUMS'] = (checksum_bytes, 0o644)
	expected_files[prefix + 'install.sh'] = ((root / 'install.sh').read_bytes().replace(b'\r\n', b'\n'), 0o755)
	for doc in ('LICENSE', 'NOTICE'):
		expected_files[prefix + doc] = ((root / doc).read_bytes().replace(b'\r\n', b'\n'), 0o644)
	with tarfile.open(bundle_path) as tf:
		members = {m.name: m for m in tf.getmembers() if m.isfile()}
		assert set(members.keys()) == set(expected_files.keys()), (
			f'Bundle file mismatch: got {sorted(members.keys())}, expected {sorted(expected_files.keys())}'
		)
		for name, (expected_data, expected_mode) in expected_files.items():
			member = members[name]
			assert member.mode == expected_mode, (name, oct(member.mode), oct(expected_mode))
			assert tf.extractfile(member).read() == expected_data, f'Bundle content mismatch: {name}'
	print('OK', bundle_path.name)


def main():
	root = Path(__file__).resolve().parents[1]
	builder = load_builder(root)
	parser = argparse.ArgumentParser(description='Validate built MaoFan packages and SHA256 checksums.')
	parser.add_argument('--dist', type=Path, default=root / 'dist', help='package directory (default: dist)')
	parser.add_argument('--no-minify', action='store_true', help='expect unminified CSS/JS assets')
	parser.add_argument('--require-bundle', action='store_true', help='require and validate all-in-one bundle archive')
	args = parser.parse_args()
	minify = not args.no_minify

	ipks = sorted(p for p in args.dist.glob('*.ipk') if p.name.partition('_')[0] in builder.DEPS)
	assert len(ipks) == 3, f'Expected 3 ipk packages, got {[p.name for p in ipks]}'
	checksums = ''.join(f'{hashlib.sha256(pkg.read_bytes()).hexdigest()}  {pkg.name}\n' for pkg in ipks)
	checksum_bytes = checksums.encode('ascii')
	assert (args.dist / 'SHA256SUMS').read_bytes() == checksum_bytes, 'Invalid SHA256SUMS'

	versions = {name: makefile_version(root, name) for name in ('luci-theme-maofan', 'luci-app-maofan', 'maofan-data')}
	assert len(set(versions.values())) == 1, f'Makefile versions differ: {versions}'
	version = next(iter(versions.values()))
	data_makefile = (root / 'packages/maofan-data/Makefile').read_text(encoding='utf-8')
	prerm = data_makefile.split('define Package/maofan-data/prerm\n', 1)[1].split('endef', 1)[0]
	for command in ('/etc/init.d/maofan-collector disable', 'rm -f /tmp/maofan-history.json'):
		assert any('[ "$$1" = upgrade ] || ' + command in line for line in prerm.splitlines()), command

	found_members = {}
	page_bundles = builder.PAGE_BUNDLES
	bundles = {
		'www/luci-static/maofan/cascade.css': ('luci-theme-maofan', 'cascade'),
		'www/luci-static/maofan/theme.js': ('luci-theme-maofan', 'theme'),
		'www/luci-static/resources/maofan/dashboard.css': ('luci-app-maofan', 'dashboard'),
	}
	expected_docs = {
		doc: (root / doc).read_bytes().replace(b'\r\n', b'\n') for doc in builder.LEGAL_DOCS
	}
	packaged_js = []

	for pkg in ipks:
		package, pkg_version, architecture = pkg.name.removesuffix('.ipk').split('_')
		assert package in versions and pkg_version == versions[package] and architecture == 'all', pkg.name
		with tarfile.open(pkg) as t:
			with tarfile.open(fileobj=t.extractfile('./control.tar.gz')) as c:
				control = c.extractfile('./control').read().decode('utf-8')
				assert f'Package: {package}\n' in control, pkg.name
				assert f'Version: {versions[package]}\n' in control, pkg.name
				if package == 'maofan-data':
					depends = re.search(r'^Depends: (.+)$', control, re.M)
					assert depends and 'rpcd-mod-rrdns' in depends[1].split(', '), 'Missing upstream DNS runtime dependency'
					postinst = c.extractfile('./postinst').read()
					for parameter in ('oui_icons', 'wifi_query', 'graph', 'scope', 'target', 'update_start', 'update_status', 'release_latest'):
						assert f'"{parameter}"'.encode() in postinst, f'Missing {parameter} RPC upgrade probe'
					prerm_bytes = c.extractfile('./prerm').read()
					assert b'[ "$1" = upgrade ] || /etc/init.d/maofan-collector disable' in prerm_bytes
					assert b'[ "$1" = upgrade ] || rm -f /tmp/maofan-history.json' in prerm_bytes
			with tarfile.open(fileobj=t.extractfile('./data.tar.gz')) as d:
				members = {}
				for m in d.getmembers():
					assert '\\' not in m.name, (pkg.name, m.name)
					norm = Path(m.name).as_posix()
					assert not {'screenshots', 'preview', 'tests'}.intersection(Path(norm).parts), f'Development artifact packaged: {norm}'
					members[norm] = m
				found_members[pkg.name] = set(members.keys())
				for doc, doc_bytes in expected_docs.items():
					doc_rel = f'usr/share/doc/{package}/{doc}'
					assert doc_rel in members, f'Missing {doc_rel} in {pkg.name}'
					assert d.extractfile(members[doc_rel]).read() == doc_bytes, f'{doc_rel} mismatch in {pkg.name}'
				for name, m in members.items():
					assert '..' not in Path(name).parts and not Path(name).is_absolute()
					if not m.isfile():
						continue
					for parent in Path(name).parents:
						ps = parent.as_posix()
						if ps != '.':
							assert ps in members, (pkg.name, name, ps)
					content = d.extractfile(m).read()
					if name in bundles:
						pkg_dir, source = bundles[name]
						expected = builder.bundle_asset(
							root / 'packages' / pkg_dir, source, Path(name).suffix, minify=minify
						)
						assert content == expected, name
					elif name.startswith('www/luci-static/maofan/pages/') and name.endswith('.js'):
						page = Path(name).stem
						assert page in page_bundles, name
						expected = builder.bundle_asset(
							root / 'packages/luci-theme-maofan', 'theme-pages', '.js', page_bundles[page], minify=minify
						)
						assert content == expected, name
					elif name.startswith('www/') and builder.should_minify(name):
						src_file = root / 'packages' / package / 'htdocs' / name.removeprefix('www/')
						assert src_file.is_file(), f'Unexpected packaged asset {name} in {pkg.name}'
						raw_src = src_file.read_bytes().replace(b'\r\n', b'\n')
						expected = builder.minify_asset(name, raw_src) if minify else raw_src
						assert content == expected, f'Asset mismatch for {pkg.name}:{name}'
						if name.endswith('.js'):
							src_requires = re.findall(r"^'require [^']+';$", raw_src.decode('utf-8'), re.M)
							if src_requires:
								pkg_lines = content.decode('utf-8').splitlines()
								for req_line in src_requires:
									assert req_line in pkg_lines[:len(src_requires) + 2], (
										f'LuCI require prologue lost in {pkg.name}:{name}: {req_line}'
									)
					if name.endswith('.js') and '/vendor/' not in name:
						packaged_js.append((f'{pkg.name}:{name}', content))
					if name.endswith('.json'):
						json.loads(content)
					if name == 'usr/share/maofan/theme-version':
						assert content.decode('ascii').strip() == pkg.name.split('_')[1]
					if (
						name.endswith(('.lua', '.htm', '.sh'))
						or 'libexec/rpcd/' in name
						or 'etc/init.d/' in name
						or 'uci-defaults/' in name
						or name.endswith('maofan-run')
					):
						assert b'\r\n' not in content, f'CRLF found in {pkg.name}:{name}'
					if (
						'libexec/rpcd/' in name
						or name.endswith('maofan-run')
						or '/uci-defaults/' in name
						or 'etc/init.d/' in name
					):
						assert m.mode == 0o755, (name, oct(m.mode))
		print('OK', pkg.name)

	with tempfile.TemporaryDirectory(prefix='maofan-pkg-js-') as td:
		for idx, (label, raw) in enumerate(packaged_js):
			tmp_js = Path(td) / f'{idx}.js'
			tmp_js.write_bytes(raw)
			res = subprocess.run(['node', '--check', str(tmp_js)], capture_output=True, text=True)
			assert res.returncode == 0, f'Packaged JS syntax error in {label}:\n{res.stderr}'
	print(f'OK node --check ({len(packaged_js)} packaged non-vendor JS files)')

	theme_pkg = next(k for k in found_members if k.startswith('luci-theme-maofan_'))
	assert 'www/luci-static/maofan/logo.svg' not in found_members[theme_pkg], 'Obsolete logo.svg is packaged'
	for req in [
		*(f'www/luci-static/maofan/pages/{page}.js' for page in page_bundles),
		'www/luci-static/maofan/login.js',
		'usr/lib/lua/luci/view/themes/maofan/header.htm',
		'usr/lib/lua/luci/view/themes/maofan/footer.htm',
		'usr/lib/lua/luci/view/themes/maofan/sysauth.htm',
		'usr/lib/lua/luci/view/themes/maofan/theme_mode.htm',
		'usr/share/maofan/theme-version',
		'usr/share/doc/luci-theme-maofan/LICENSE',
		'usr/share/doc/luci-theme-maofan/NOTICE',
		'www/luci-static/maofan/appearance.js',
		'www/luci-static/maofan/tooltip.js',
		'www/luci-static/maofan/cascade.css',
		'www/luci-static/maofan/theme.js',
		'www/luci-static/maofan/login.css',
		'www/luci-static/resources/menu-maofan.js',
		'usr/share/rpcd/acl.d/luci-theme-maofan-opkg-upload.json',
		'etc/uci-defaults/30-luci-theme-maofan',
	]:
		assert req in found_members[theme_pkg], f'Missing {req} in {theme_pkg}'

	app_pkg = next(k for k in found_members if k.startswith('luci-app-maofan_'))
	for req in [
		*(f'www/luci-static/resources/maofan/{module}.js' for module in (
			'dashboard_layout', 'dashboard_controls', 'dashboard_devices', 'dashboard_panels',
			'drawer_charts', 'drawer_static_ip', 'format')),
		'usr/share/rpcd/acl.d/luci-app-maofan.json',
		'usr/share/doc/luci-app-maofan/LICENSE',
		'usr/share/doc/luci-app-maofan/NOTICE',
		'www/luci-static/resources/maofan/dashboard.css',
		'www/luci-static/resources/maofan/board_info.js',
		'www/luci-static/resources/maofan/connections.js',
		'www/luci-static/resources/maofan/connections_graph.js',
		'www/luci-static/resources/maofan/network_features.js',
		'www/luci-static/resources/maofan/offload_notice.js',
		'www/luci-static/resources/maofan/release_updates.js',
		'www/luci-static/resources/maofan/router_status.js',
		'www/luci-static/resources/maofan/settings_dialog.js',
		'www/luci-static/resources/view/maofan/overview.js',
	]:
		assert req in found_members[app_pkg], f'Missing {req} in {app_pkg}'

	data_pkg = next(k for k in found_members if k.startswith('maofan-data_'))
	for req in [
		'usr/share/maofan/board_info.lua',
		'usr/share/maofan/client_ips.lua',
		'usr/share/maofan/clients.lua',
		'usr/share/maofan/hostnames.lua',
		'usr/share/maofan/iputil.lua',
		'usr/share/maofan/oui.lua',
		'usr/share/maofan/common.lua',
		'usr/share/maofan/wan.lua',
		'usr/share/maofan/wifi.lua',
		'usr/share/maofan/conntrack_accounting.lua',
		'usr/share/maofan/ct_policy.lua',
		'usr/share/maofan/snapshot.lua',
		'usr/share/maofan/hardware_ports.lua',
		'usr/share/maofan/collector.lua',
		'usr/share/maofan/connections.lua',
		'usr/share/maofan/connections_graph.lua',
		'usr/share/maofan/device_save.lua',
		'usr/share/maofan/self_update.lua',
		'usr/share/maofan/settings_save.lua',
		'usr/share/maofan/network_features.lua',
		'usr/share/maofan/static_ip.lua',
		'usr/share/maofan/stun.lua',
		'usr/share/maofan/setsid.lua',
		'usr/share/maofan/jobs.lua',
		'usr/share/maofan/stun_firewall.lua',
		'usr/share/maofan/wallpapers.lua',
		'usr/share/doc/maofan-data/LICENSE',
		'usr/share/doc/maofan-data/NOTICE',
		'usr/libexec/rpcd/maofan',
		'usr/libexec/maofan-run',
		'etc/init.d/maofan-collector',
		'etc/config/maofan',
	]:
		assert req in found_members[data_pkg], f'Missing {req} in {data_pkg}'

	if args.require_bundle or (args.dist / f'maofan_{version}_all-bundle.tar.gz').is_file():
		check_bundle(root, args.dist, version, ipks, checksum_bytes)

	print('ALL 21.02 PACKAGE CHECKS PASSED')


if __name__ == '__main__':
	main()
