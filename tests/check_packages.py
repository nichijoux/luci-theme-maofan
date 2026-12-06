from pathlib import Path
import hashlib
import tarfile
import json
import re


def makefile_version(package):
	text = (root / 'packages' / package / 'Makefile').read_text(encoding='utf-8')
	values = []
	for key, pattern in [('PKG_VERSION', r'[0-9]+\.[0-9]+\.[0-9]+'), ('PKG_RELEASE', r'[0-9]+')]:
		matches = re.findall(r'^' + key + r'\s*:?=\s*([^\s#]+)\s*(?:#.*)?$', text, re.M)
		assert len(matches) == 1 and re.fullmatch(pattern, matches[0]), (package, key)
		values.append(matches[0])
	return f'{values[0]}-r{values[1]}'


root = Path(__file__).resolve().parents[1]
ipks = sorted((root / 'dist').glob('*.ipk'))
assert len(ipks) == 3, f'Expected 3 ipk packages, got {[p.name for p in ipks]}'
checksums = ''.join(f'{hashlib.sha256(pkg.read_bytes()).hexdigest()}  {pkg.name}\n' for pkg in ipks)
assert (root / 'dist' / 'SHA256SUMS').read_bytes() == checksums.encode('ascii'), 'Invalid SHA256SUMS'

versions = {name: makefile_version(name) for name in ('luci-theme-maofan', 'luci-app-maofan', 'maofan-data')}
assert len(set(versions.values())) == 1, f'Makefile versions differ: {versions}'
data_makefile = (root / 'packages/maofan-data/Makefile').read_text(encoding='utf-8')
prerm = data_makefile.split('define Package/maofan-data/prerm\n', 1)[1].split('endef', 1)[0]
for command in ('/etc/init.d/maofan-collector disable', 'rm -f /tmp/maofan-history.json'):
	assert any('[ "$$1" = upgrade ] || ' + command in line for line in prerm.splitlines()), command

found_members = {}
page_bundles = {
	'crontab': ['crontab-parser.js', 'crontab-ui.js'],
	'firewall-status': ['firewall-status.js'],
	'routes-processes': ['routes-processes.js'],
	'package-upload': ['package-upload.js'],
}
bundles = {
	'www/luci-static/maofan/cascade.css': ('luci-theme-maofan', 'cascade'),
	'www/luci-static/maofan/theme.js': ('luci-theme-maofan', 'theme'),
	'www/luci-static/resources/maofan/dashboard.css': ('luci-app-maofan', 'dashboard'),
}

for pkg in ipks:
	package, version, architecture = pkg.name.removesuffix('.ipk').split('_')
	assert package in versions and version == versions[package] and architecture == 'all', pkg.name
	with tarfile.open(pkg) as t:
		with tarfile.open(fileobj=t.extractfile('./control.tar.gz')) as c:
			control = c.extractfile('./control').read().decode('utf-8')
			assert f'Package: {package}\n' in control, pkg.name
			assert f'Version: {versions[package]}\n' in control, pkg.name
			if package == 'maofan-data':
				prerm = c.extractfile('./prerm').read()
				assert b'[ "$1" = upgrade ] || /etc/init.d/maofan-collector disable' in prerm
				assert b'[ "$1" = upgrade ] || rm -f /tmp/maofan-history.json' in prerm
		with tarfile.open(fileobj=t.extractfile('./data.tar.gz')) as d:
			members = {}
			for m in d.getmembers():
				assert '\\' not in m.name, (pkg.name, m.name)
				norm = Path(m.name).as_posix()
				members[norm] = m
			found_members[pkg.name] = set(members.keys())
			for name, m in members.items():
				assert '..' not in Path(name).parts and not Path(name).is_absolute()
				if not m.isfile():
					continue
				for parent in Path(name).parents:
					ps = parent.as_posix()
					if ps != '.':
						assert ps in members, (pkg.name, name, ps)
				content = d.extractfile(m).read()
				# Validate directly installed assets too, not only generated bundles.
				source_base = root / 'packages' / pkg.name.split('_')[0]
				if name.startswith('www/'):
					source_path = source_base / 'htdocs' / name.removeprefix('www/')
				elif name.startswith('usr/lib/lua/luci/view/'):
					source_path = source_base / 'luasrc/view' / name.removeprefix('usr/lib/lua/luci/view/')
				else:
					source_path = source_base / 'root' / name
				if source_path.is_file():
					expected_source = source_path.read_bytes()
					if source_path.suffix.lower() in {'.lua', '.htm', '.sh', '.js', '.css', '.json', '.svg', '.txt', '.md'} or any(
						part in name for part in ('/rpcd/', '/libexec/', 'uci-defaults/', 'etc/init.d/', 'etc/config/')
					):
						expected_source = expected_source.replace(b'\r\n', b'\n')
					assert content == expected_source, f'Stale package asset: {pkg.name}:{name}'
				if name in bundles:
					package, source = bundles[name]
					parts = sorted((root / 'packages' / package / 'src' / source).glob('*' + Path(name).suffix))
					assert parts, name
					expected = b''.join(p.read_bytes().replace(b'\r\n', b'\n') for p in parts)
					if name.endswith('.js'):
						expected = b'(function() {\n"use strict";\n' + expected + b'mountTheme();\n})();\n'
					assert content == expected, name
				if name.startswith('www/luci-static/maofan/pages/') and name.endswith('.js'):
					page = Path(name).stem
					assert page in page_bundles, name
					base = root / 'packages/luci-theme-maofan/src/theme-pages'
					expected = b''.join((base / part).read_bytes().replace(b'\r\n', b'\n') for part in page_bundles[page])
					assert content == b'(function() {\n"use strict";\n' + expected + b'})();\n', name
				if name.endswith('.json'):
					json.loads(content)
				if name == 'usr/share/maofan/theme-version':
					assert content.decode('ascii').strip() == pkg.name.split('_')[1]
				if name.endswith(('.lua', '.htm', '.sh')) or 'libexec/rpcd/' in name or 'etc/init.d/' in name or 'uci-defaults/' in name or name.endswith('maofan-run'):
					assert b'\r\n' not in content, f'CRLF found in {pkg.name}:{name}'
				if (
					'libexec/rpcd/' in name
					or name.endswith('maofan-run')
					or '/uci-defaults/' in name
					or 'etc/init.d/' in name
				):
					assert m.mode == 0o755, (name, oct(m.mode))
	print('OK', pkg.name)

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
	'www/luci-static/maofan/appearance.js',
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
	'www/luci-static/resources/maofan/dashboard.css',
	'www/luci-static/resources/maofan/network_features.js',
	'www/luci-static/resources/maofan/release_updates.js',
	'www/luci-static/resources/maofan/router_status.js',
	'www/luci-static/resources/maofan/settings_dialog.js',
	'www/luci-static/resources/view/maofan/overview.js',
]:
	assert req in found_members[app_pkg], f'Missing {req} in {app_pkg}'

data_pkg = next(k for k in found_members if k.startswith('maofan-data_'))
for req in [
	'usr/share/maofan/clients.lua',
	'usr/share/maofan/common.lua',
	'usr/share/maofan/oui.lua',
	'usr/share/maofan/upstream_names.lua',
	'usr/share/maofan/wan.lua',
	'usr/share/maofan/conntrack_accounting.lua',
	'usr/share/maofan/snapshot.lua',
	'usr/share/maofan/hardware_ports.lua',
	'usr/share/maofan/collector.lua',
	'usr/share/maofan/connections.lua',
	'usr/share/maofan/device_save.lua',
	'usr/share/maofan/settings_save.lua',
	'usr/share/maofan/network_features.lua',
	'usr/share/maofan/static_ip.lua',
	'usr/share/maofan/stun.lua',
	'usr/share/maofan/wallpapers.lua',
	'usr/libexec/rpcd/maofan',
	'usr/libexec/maofan-run',
	'etc/init.d/maofan-collector',
	'etc/config/maofan',
]:
	assert req in found_members[data_pkg], f'Missing {req} in {data_pkg}'

print('ALL 21.02 PACKAGE CHECKS PASSED')
