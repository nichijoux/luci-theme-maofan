#!/usr/bin/env python3
"""Build reproducible architecture-independent opkg packages without an SDK."""
from pathlib import Path
import argparse
import gzip
import hashlib
import io
import os
import re
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[1]
DEPS = {
	'maofan-data': 'lua, luci-lib-nixio, luci-lib-jsonc, libuci-lua, libubus-lua, rpcd, rpcd-mod-rrdns',
	'luci-app-maofan': 'luci-base, maofan-data',
	'luci-theme-maofan': 'luci-base, luci-lib-jsonc',
}
DESCRIPTIONS = {
	'maofan-data': 'MaoFan ImmortalWrt 21.02 telemetry collector, STUN NAT probe and static IP backend (Lua)',
	'luci-app-maofan': 'MaoFan ImmortalWrt 21.02 modern home network dashboard for LuCI',
	'luci-theme-maofan': 'MaoFan modern minimalist LuCI theme for ImmortalWrt 21.02-SNAPSHOT (Lua LuCI)',
}
ASSET_BUNDLES = {
	'luci-app-maofan': {'www/luci-static/resources/maofan/dashboard.css': 'dashboard'},
	'luci-theme-maofan': {
		'www/luci-static/maofan/cascade.css': 'cascade',
		'www/luci-static/maofan/theme.js': 'theme',
	},
}
PAGE_BUNDLES = {
	'crontab': ['crontab-parser.js', 'crontab-ui.js'],
	'firewall-status': ['firewall-status.js'],
	'routes-processes': ['routes-processes.js'],
	'package-upload': ['package-upload.js'],
}
TEXT_EXTENSIONS = {'.lua', '.htm', '.sh', '.js', '.css', '.json', '.svg', '.txt', '.md'}


def package_versions(root=ROOT):
	versions = {}
	for package in DEPS:
		text = (root / 'packages' / package / 'Makefile').read_text(encoding='utf-8')
		values = []
		for key, pattern in [('PKG_VERSION', r'[0-9]+\.[0-9]+\.[0-9]+'), ('PKG_RELEASE', r'[0-9]+')]:
			matches = re.findall(r'^' + key + r'\s*:?=\s*([^\s#]+)\s*(?:#.*)?$', text, re.M)
			if len(matches) != 1 or not re.fullmatch(pattern, matches[0]):
				raise ValueError(f'{package}/Makefile: expected one literal {key}')
			values.append(matches[0])
		versions[package] = f'{values[0]}-r{values[1]}'
	if len(set(versions.values())) != 1:
		raise ValueError(f'Package versions differ: {versions}')
	return versions


def build_mtime():
	value = os.environ.get('SOURCE_DATE_EPOCH')
	if value is None:
		try:
			value = subprocess.check_output(
				['git', 'log', '-1', '--format=%ct'], cwd=ROOT, stderr=subprocess.DEVNULL, text=True
			).strip()
		except (OSError, subprocess.CalledProcessError):
			value = '0'
	if not re.fullmatch(r'[0-9]+', value) or int(value) > 0xffffffff:
		raise ValueError('SOURCE_DATE_EPOCH / git timestamp must be an unsigned 32-bit integer')
	return int(value)


BUILD_MTIME = build_mtime()


def is_text_file(rel_posix):
	return Path(rel_posix).suffix.lower() in TEXT_EXTENSIONS or any(
		part in rel_posix for part in ('/rpcd/', '/libexec/', 'uci-defaults/', 'etc/init.d/', 'etc/config/')
	)


def archive(items):
	b = io.BytesIO()
	with gzip.GzipFile(fileobj=b, mode='wb', filename='', mtime=BUILD_MTIME) as gz:
		with tarfile.open(fileobj=gz, mode='w', format=tarfile.USTAR_FORMAT) as t:
			directories = set()
			for name, _, _ in items:
				parent = Path(name).parent
				while parent.as_posix() not in ('.', '/'):
					directories.add(parent.as_posix())
					parent = parent.parent
			for directory in sorted(directories, key=lambda p: (len(Path(p).parts), p)):
				info = tarfile.TarInfo('./' + directory.lstrip('./'))
				info.type = tarfile.DIRTYPE
				info.mode = 0o755
				info.uid = info.gid = 0
				info.mtime = BUILD_MTIME
				t.addfile(info)
			for name, data, mode in sorted(items):
				info = tarfile.TarInfo(name)
				info.size = len(data)
				info.mode = mode
				info.uid = info.gid = 0
				info.mtime = BUILD_MTIME
				t.addfile(info, io.BytesIO(data))
	return b.getvalue()


def is_executable(path):
	return any(part in path for part in ('/rpcd/maofan', '/libexec/maofan-run', 'uci-defaults/', 'etc/init.d/'))


def bundle_asset(package_dir, source_dir, suffix, filenames=None):
	base = package_dir / 'src' / source_dir
	parts = [base / name for name in filenames] if filenames else sorted(base.glob('*' + suffix))
	if not parts:
		raise ValueError(f'No {suffix} sources in {base}')
	content = b''.join(p.read_bytes().replace(b'\r\n', b'\n') for p in parts)
	if suffix == '.js':
		content = b'(function() {\n"use strict";\n' + content
		if source_dir == 'theme':
			content += b'mountTheme();\n'
		content += b'})();\n'
	return content


def build(out):
	versions = package_versions()
	out.mkdir(parents=True, exist_ok=True)
	for old_ipk in out.glob('*.ipk'):
		old_ipk.unlink()
	for pkg, deps in DEPS.items():
		version = versions[pkg]
		src = ROOT / 'packages' / pkg
		files = []
		for folder, prefix in [('root', ''), ('htdocs', 'www/'), ('luasrc/view', 'usr/lib/lua/luci/view/')]:
			base = src / folder
			if not base.exists():
				continue
			for f in sorted(base.rglob('*')):
				if f.is_file():
					rel_posix = prefix + f.relative_to(base).as_posix()
					raw = f.read_bytes()
					if is_text_file(rel_posix):
						raw = raw.replace(b'\r\n', b'\n')
					mode = 0o755 if is_executable(rel_posix) else 0o644
					files.append(('./' + rel_posix, raw, mode))
		for target, source in ASSET_BUNDLES.get(pkg, {}).items():
			files.append(('./' + target, bundle_asset(src, source, Path(target).suffix), 0o644))
		if pkg == 'luci-theme-maofan':
			for page, names in PAGE_BUNDLES.items():
				files.append((f'./www/luci-static/maofan/pages/{page}.js',
					bundle_asset(src, 'theme-pages', '.js', names), 0o644))
			files.append(('./usr/share/maofan/theme-version', (version + '\n').encode('ascii'), 0o644))
		control = (
			f'Package: {pkg}\nVersion: {version}\nArchitecture: all\nDepends: {deps}\n'
			f'Section: luci\nLicense: Apache-2.0\nDescription: {DESCRIPTIONS[pkg]}\n'
			f'Installed-Size: {sum(len(x[1]) for x in files)}\n'
		)
		post = '#!/bin/sh\n[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n'
		if pkg == 'luci-theme-maofan':
			post += '/etc/uci-defaults/30-luci-theme-maofan\nrm -rf /tmp/luci-modulecache\n'
		elif pkg == 'luci-app-maofan':
			post += 'rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache\n'
		else:
			post += (
				'if command -v ubus >/dev/null 2>&1; then\n'
				'  rpc_schema="$(ubus -v list maofan 2>/dev/null)"\n'
				'  if ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"network_save"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"oui_icons"\' || \\\n'
				'    ! ubus list network.rrdns 2>/dev/null | grep -Fxq \'network.rrdns\'; then\n'
				'    /etc/init.d/rpcd reload >/dev/null 2>&1 || true\n  fi\nelse\n'
				'  /etc/init.d/rpcd reload >/dev/null 2>&1 || true\nfi\n'
				'/etc/init.d/maofan-collector enable >/dev/null 2>&1 || true\n'
				'/etc/init.d/maofan-collector restart >/dev/null 2>&1 || true\n'
			)
		controls = [('./control', control.encode('utf-8'), 0o644),
			('./postinst', (post + 'exit 0\n').encode('utf-8'), 0o755)]
		if pkg == 'maofan-data':
			controls.append(('./conffiles', b'/etc/config/maofan\n', 0o644))
			prerm = (
				'#!/bin/sh\n[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n'
				'/etc/init.d/maofan-collector stop >/dev/null 2>&1 || true\n'
				'[ "$1" = upgrade ] || /etc/init.d/maofan-collector disable >/dev/null 2>&1 || true\n'
				'[ "$1" = upgrade ] || rm -f /tmp/maofan-history.json /tmp/maofan-history.json.new\nexit 0\n'
			)
			controls.append(('./prerm', prerm.encode('utf-8'), 0o755))
		if pkg == 'luci-theme-maofan':
			rm = (
				'#!/bin/sh\n[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n[ "$1" = upgrade ] && exit 0\n'
				'uci -q delete luci.themes.Maofan\n'
				'if [ "$(uci -q get luci.main.mediaurlbase)" = /luci-static/maofan ]; then\n'
				'  if [ -d /www/luci-static/bootstrap ]; then uci set luci.main.mediaurlbase=/luci-static/bootstrap\n'
				'  elif [ -d /www/luci-static/argon ]; then uci set luci.main.mediaurlbase=/luci-static/argon; fi\nfi\n'
				'uci commit luci\nrm -rf /tmp/luci-indexcache* /tmp/luci-modulecache\nexit 0\n'
			)
			controls.append(('./postrm', rm.encode('utf-8'), 0o755))
		result = archive([('./debian-binary', b'2.0\n', 0o644),
			('./control.tar.gz', archive(controls), 0o644), ('./data.tar.gz', archive(files), 0o644)])
		path = out / f'{pkg}_{version}_all.ipk'
		path.write_bytes(result)
		print(path.name, len(result))
	checksums = ''.join(hashlib.sha256(f.read_bytes()).hexdigest() + '  ' + f.name + '\n'
		for f in sorted(out.glob('*.ipk')))
	(out / 'SHA256SUMS').write_bytes(checksums.encode('ascii'))


def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('--out', type=Path, default=ROOT / 'dist', help='output directory (default: dist)')
	args = parser.parse_args()
	try:
		build(args.out)
	except (ValueError, OSError) as error:
		parser.exit(1, f'Build failed: {error}\n')


if __name__ == '__main__':
	main()
