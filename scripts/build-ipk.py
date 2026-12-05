#!/usr/bin/env python3
"""Build architecture-independent opkg packages for ImmortalWrt 21.02-SNAPSHOT without an SDK."""
from pathlib import Path
import io
import tarfile
import hashlib
import time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist'
OUT.mkdir(exist_ok=True)
VERSION = '1.3.4-r10'
BUILD_MTIME = int(time.time())

DEPS = {
	'maofan-data': 'lua, luci-lib-nixio, luci-lib-jsonc, libuci-lua, libubus-lua, rpcd',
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

TEXT_EXTENSIONS = {'.lua', '.htm', '.sh', '.js', '.css', '.json', '.svg', '.txt', '.md'}


def is_text_file(rel_posix):
	p = Path(rel_posix)
	if p.suffix.lower() in TEXT_EXTENSIONS:
		return True
	return (
		'/rpcd/' in rel_posix
		or '/libexec/' in rel_posix
		or 'uci-defaults/' in rel_posix
		or 'etc/init.d/' in rel_posix
		or 'etc/config/' in rel_posix
	)


def archive(items):
	b = io.BytesIO()
	with tarfile.open(fileobj=b, mode='w:gz', format=tarfile.USTAR_FORMAT) as t:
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
		for name, data, mode in items:
			info = tarfile.TarInfo(name)
			info.size = len(data)
			info.mode = mode
			info.uid = info.gid = 0
			info.mtime = BUILD_MTIME
			t.addfile(info, io.BytesIO(data))
	return b.getvalue()


def is_executable(path):
	return (
		'/rpcd/maofan' in path
		or '/libexec/maofan-run' in path
		or 'uci-defaults/' in path
		or 'etc/init.d/' in path
	)


def bundle_asset(package_dir, source_dir, suffix):
	parts = sorted((package_dir / 'src' / source_dir).glob('*' + suffix))
	if not parts:
		raise ValueError(f'No {suffix} sources in {package_dir / "src" / source_dir}')
	content = b''.join(p.read_bytes().replace(b'\r\n', b'\n') for p in parts)
	if suffix == '.js':
		content = b'(function() {\n"use strict";\n' + content + b'mountTheme();\n})();\n'
	return content


for old_ipk in OUT.glob('*.ipk'):
	old_ipk.unlink()

for pkg, deps in DEPS.items():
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
		raw = bundle_asset(src, source, Path(target).suffix)
		files.append(('./' + target, raw, 0o644))
	if pkg == 'luci-theme-maofan':
		files.append(('./usr/share/maofan/theme-version', (VERSION + '\n').encode('ascii'), 0o644))

	control = (
		f'Package: {pkg}\n'
		f'Version: {VERSION}\n'
		f'Architecture: all\n'
		f'Depends: {deps}\n'
		f'Section: luci\n'
		f'License: Apache-2.0\n'
		f'Description: {DESCRIPTIONS.get(pkg, "MaoFan OpenWrt package")}\n'
		f'Installed-Size: {sum(len(x[1]) for x in files)}\n'
	)

	post = '#!/bin/sh\n[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n'
	if pkg == 'luci-theme-maofan':
		post += '/etc/uci-defaults/30-luci-theme-maofan\n'
		post += 'rm -rf /tmp/luci-modulecache\n'
	elif pkg == 'luci-app-maofan':
		post += 'rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache\n'
	elif pkg == 'maofan-data':
		post += (
			'if command -v ubus >/dev/null 2>&1; then\n'
			'  if ! ubus -v list maofan 2>/dev/null | grep -q \'"network_save"\'; then\n'
			'    /etc/init.d/rpcd reload >/dev/null 2>&1 || true\n'
			'  fi\n'
			'else\n'
			'  /etc/init.d/rpcd reload >/dev/null 2>&1 || true\n'
			'fi\n'
		)
		post += '/etc/init.d/maofan-collector enable >/dev/null 2>&1 || true\n'
		post += '/etc/init.d/maofan-collector restart >/dev/null 2>&1 || true\n'
	post += 'exit 0\n'

	controls = [
		('./control', control.encode('utf-8'), 0o644),
		('./postinst', post.encode('utf-8'), 0o755),
	]

	if pkg == 'maofan-data':
		controls.append(('./conffiles', b'/etc/config/maofan\n', 0o644))
		prerm = (
			'#!/bin/sh\n'
			'[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n'
			'/etc/init.d/maofan-collector stop >/dev/null 2>&1 || true\n'
			'[ "$1" = upgrade ] || /etc/init.d/maofan-collector disable >/dev/null 2>&1 || true\n'
			'[ "$1" = upgrade ] || rm -f /tmp/maofan-history.json /tmp/maofan-history.json.new\n'
			'exit 0\n'
		)
		controls.append(('./prerm', prerm.encode('utf-8'), 0o755))

	if pkg == 'luci-theme-maofan':
		rm = (
			'#!/bin/sh\n'
			'[ -n "${IPKG_INSTROOT:-}" ] && exit 0\n'
			'[ "$1" = upgrade ] && exit 0\n'
			'uci -q delete luci.themes.Maofan\n'
			'if [ "$(uci -q get luci.main.mediaurlbase)" = /luci-static/maofan ]; then\n'
			'  if [ -d /www/luci-static/bootstrap ]; then uci set luci.main.mediaurlbase=/luci-static/bootstrap\n'
			'  elif [ -d /www/luci-static/argon ]; then uci set luci.main.mediaurlbase=/luci-static/argon; fi\n'
			'fi\n'
			'uci commit luci\n'
			'rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache\n'
			'exit 0\n'
		)
		controls.append(('./postrm', rm.encode('utf-8'), 0o755))

	result = archive([
		('./debian-binary', b'2.0\n', 0o644),
		('./control.tar.gz', archive(controls), 0o644),
		('./data.tar.gz', archive(files), 0o644),
	])
	path = OUT / f'{pkg}_{VERSION}_all.ipk'
	path.write_bytes(result)
	print(path.name, len(result))

checksums = ''.join(
	hashlib.sha256(f.read_bytes()).hexdigest() + '  ' + f.name + '\n'
	for f in sorted(OUT.glob('*.ipk'))
)
(OUT / 'SHA256SUMS').write_bytes(checksums.encode('ascii'))
