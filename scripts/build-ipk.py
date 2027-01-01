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
import tempfile
import time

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
LEGAL_DOCS = ('LICENSE', 'NOTICE')

CSS_NO_SPACE_BEFORE = set('{};,>~)!')
CSS_NO_SPACE_AFTER = set('{};,:>~(')

JS_REGEX_PREV_KEYWORDS = {
	'return', 'case', 'throw', 'in', 'instanceof', 'typeof', 'void',
	'delete', 'new', 'do', 'else', 'yield', 'await', 'of',
}
JS_CONTROL_PAREN_KEYWORDS = {'if', 'while', 'for', 'with'}
JS_ID_START = set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$')
JS_ID_CONT = JS_ID_START | set('0123456789')
JS_PROLOGUE_RE = re.compile(
	r"""^(?:'(?:use strict|require\s+[^']+)'|"(?:use strict|require\s+[^"]+)")\s*;?$"""
)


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
			dirty = subprocess.check_output(
				['git', 'status', '--porcelain'], cwd=ROOT, stderr=subprocess.DEVNULL, text=True
			).strip()
			if dirty:
				value = str(int(time.time()))
			else:
				value = subprocess.check_output(
					['git', 'log', '-1', '--format=%ct'], cwd=ROOT, stderr=subprocess.DEVNULL, text=True
				).strip()
		except (OSError, subprocess.CalledProcessError):
			value = str(int(time.time()))
	if not re.fullmatch(r'[0-9]+', value) or int(value) > 0xffffffff:
		raise ValueError('SOURCE_DATE_EPOCH / git timestamp must be an unsigned 32-bit integer')
	return int(value)


BUILD_MTIME = build_mtime()


def is_text_file(rel_posix):
	return Path(rel_posix).suffix.lower() in TEXT_EXTENSIONS or any(
		part in rel_posix for part in ('/rpcd/', '/libexec/', 'uci-defaults/', 'etc/init.d/', 'etc/config/')
	)


def should_minify(rel_posix):
	parts = Path(rel_posix).parts
	if 'vendor' in parts:
		return False
	return Path(rel_posix).suffix.lower() in ('.css', '.js')


def minify_css(text):
	"""Lossless zero-dependency CSS minifier preserving strings, url(), calc() and descendant selectors."""
	text = text.replace('\r\n', '\n')
	out = []
	i = 0
	n = len(text)
	pending_space = False
	while i < n:
		ch = text[i]
		if ch == '/' and i + 1 < n and text[i + 1] == '*':
			keep = i + 2 < n and text[i + 2] == '!'
			end = text.find('*/', i + 2)
			if end == -1:
				if keep:
					out.append(text[i:])
				break
			if keep:
				if pending_space and out and out[-1] not in CSS_NO_SPACE_AFTER:
					out.append(' ')
				out.append(text[i:end + 2])
				pending_space = False
			elif out and out[-1] not in CSS_NO_SPACE_AFTER:
				pending_space = True
			i = end + 2
			continue
		if ch in ('"', "'"):
			if pending_space and out and out[-1] not in CSS_NO_SPACE_AFTER:
				out.append(' ')
			pending_space = False
			q = ch
			j = i + 1
			while j < n:
				if text[j] == '\\' and j + 1 < n:
					j += 2
					continue
				if text[j] == q:
					j += 1
					break
				j += 1
			out.append(text[i:j])
			i = j
			continue
		if (
			ch in ('u', 'U')
			and text[i:i + 4].lower() == 'url('
			and (i == 0 or not (text[i - 1].isalnum() or text[i - 1] in '-_'))
		):
			if pending_space and out and out[-1] not in CSS_NO_SPACE_AFTER:
				out.append(' ')
			pending_space = False
			j = i + 4
			while j < n and text[j] in ' \t\r\n\f':
				j += 1
			if j < n and text[j] in ('"', "'"):
				q = text[j]
				k = j + 1
				while k < n:
					if text[k] == '\\' and k + 1 < n:
						k += 2
						continue
					if text[k] == q:
						k += 1
						break
					k += 1
				inner = text[j:k]
				while k < n and text[k] in ' \t\r\n\f':
					k += 1
				if k < n and text[k] == ')':
					k += 1
				out.append('url(' + inner + ')')
				i = k
				continue
			k = j
			while k < n and text[k] != ')':
				if text[k] == '\\' and k + 1 < n:
					k += 2
					continue
				k += 1
			inner = text[j:k].strip()
			if k < n and text[k] == ')':
				k += 1
			out.append('url(' + inner + ')')
			i = k
			continue
		if ch in ' \t\r\n\f':
			if out and out[-1] not in CSS_NO_SPACE_AFTER:
				pending_space = True
			i += 1
			continue
		if ch == '}' and out and out[-1] == ';':
			out.pop()
			pending_space = False
		if pending_space:
			if ch not in CSS_NO_SPACE_BEFORE:
				out.append(' ')
			pending_space = False
		out.append(ch)
		i += 1
	result = ''.join(out).strip()
	return (result + '\n') if result else ''


def _minify_js_body(text):
	out = []
	i = 0
	n = len(text)
	pending_ws = ''
	last_tok_kind = 'start'
	last_tok_val = ''
	tpl_braces = []
	paren_control = []

	def emit_sep(next_kind, next_ch):
		nonlocal pending_ws
		if not pending_ws or not out:
			pending_ws = ''
			return
		prev_ch = out[-1][-1]
		if pending_ws == '\n':
			if prev_ch in '{(,;[' and next_ch not in ('+', '-'):
				pending_ws = ''
				return
			out.append('\n')
			pending_ws = ''
			return
		need = False
		if (prev_ch in JS_ID_CONT or ord(prev_ch) > 127) and (next_ch in JS_ID_CONT or ord(next_ch) > 127):
			need = True
		elif prev_ch in '+-' and next_ch == prev_ch:
			need = True
		elif prev_ch == '/' and next_ch in ('/', '*'):
			need = True
		elif prev_ch == '<' and next_ch == '!':
			need = True
		elif prev_ch == '-' and next_ch == '>':
			need = True
		elif prev_ch == '?' and next_ch == '.':
			need = True
		elif prev_ch in '.0123456789' and next_ch == '.':
			need = True
		elif next_kind == 'regex' and (prev_ch in JS_ID_CONT or prev_ch == '/'):
			need = True
		if need:
			out.append(' ')
		pending_ws = ''

	def can_start_regex():
		if last_tok_kind in ('start', 'op', 'punct', 'block_close'):
			return True
		return last_tok_kind == 'id' and last_tok_val in JS_REGEX_PREV_KEYWORDS

	while i < n:
		ch = text[i]
		if ch in ' \t\r\n\f\v':
			if ch == '\n':
				pending_ws = '\n'
			elif pending_ws != '\n':
				pending_ws = ' '
			i += 1
			continue
		if ch == '/' and i + 1 < n and text[i + 1] == '/':
			j = text.find('\n', i + 2)
			if j == -1:
				break
			pending_ws = '\n'
			i = j + 1
			continue
		if ch == '/' and i + 1 < n and text[i + 1] == '*':
			keep = i + 2 < n and text[i + 2] == '!'
			end = text.find('*/', i + 2)
			if end == -1:
				if keep:
					emit_sep('punct', '/')
					out.append(text[i:])
				break
			comment = text[i:end + 2]
			if keep:
				emit_sep('punct', '/')
				out.append(comment)
				pending_ws = '\n' if '\n' in comment else ' '
			elif '\n' in comment:
				pending_ws = '\n'
			elif pending_ws != '\n':
				pending_ws = ' '
			i = end + 2
			continue
		if ch == '/' and can_start_regex():
			j = i + 1
			in_class = False
			while j < n:
				c = text[j]
				if c == '\\' and j + 1 < n:
					j += 2
					continue
				if c == '[':
					in_class = True
				elif c == ']':
					in_class = False
				elif c == '/' and not in_class:
					j += 1
					break
				elif c == '\n':
					break
				j += 1
			while j < n and text[j] in JS_ID_START:
				j += 1
			emit_sep('regex', '/')
			tok = text[i:j]
			out.append(tok)
			last_tok_kind, last_tok_val = 'regex', tok
			i = j
			continue
		if ch in ('"', "'"):
			j = i + 1
			while j < n:
				c = text[j]
				if c == '\\' and j + 1 < n:
					j += 2
					continue
				if c == ch:
					j += 1
					break
				j += 1
			emit_sep('str', ch)
			tok = text[i:j]
			out.append(tok)
			last_tok_kind, last_tok_val = 'str', tok
			i = j
			continue
		if ch == '`':
			emit_sep('str', '`')
			j = i + 1
			while j < n:
				c = text[j]
				if c == '\\' and j + 1 < n:
					j += 2
					continue
				if c == '`':
					j += 1
					out.append(text[i:j])
					last_tok_kind, last_tok_val = 'str', '`'
					i = j
					break
				if c == '$' and j + 1 < n and text[j + 1] == '{':
					j += 2
					out.append(text[i:j])
					tpl_braces.append(0)
					last_tok_kind, last_tok_val = 'punct', '${'
					i = j
					break
				j += 1
			else:
				out.append(text[i:])
				break
			continue
		if ch == '}' and tpl_braces and tpl_braces[-1] == 0:
			tpl_braces.pop()
			pending_ws = ''
			out.append('}')
			j = i + 1
			while j < n:
				c = text[j]
				if c == '\\' and j + 1 < n:
					j += 2
					continue
				if c == '`':
					j += 1
					out.append(text[i + 1:j])
					last_tok_kind, last_tok_val = 'str', '`'
					i = j
					break
				if c == '$' and j + 1 < n and text[j + 1] == '{':
					j += 2
					out.append(text[i + 1:j])
					tpl_braces.append(0)
					last_tok_kind, last_tok_val = 'punct', '${'
					i = j
					break
				j += 1
			else:
				out.append(text[i + 1:])
				break
			continue
		if ch in JS_ID_START or ord(ch) > 127:
			j = i + 1
			while j < n and (text[j] in JS_ID_CONT or ord(text[j]) > 127):
				j += 1
			tok = text[i:j]
			emit_sep('id', ch)
			out.append(tok)
			last_tok_kind, last_tok_val = 'id', tok
			i = j
			continue
		if ch.isdigit() or (ch == '.' and i + 1 < n and text[i + 1].isdigit()):
			j = i + 1
			while j < n and (text[j] in JS_ID_CONT or text[j] == '.'):
				if text[j] in 'eE' and j + 1 < n and text[j + 1] in '+-':
					j += 2
					continue
				j += 1
			tok = text[i:j]
			emit_sep('num', ch)
			out.append(tok)
			last_tok_kind, last_tok_val = 'num', tok
			i = j
			continue
		if ch in '+-' and i + 1 < n and text[i + 1] == ch:
			tok = ch + ch
			emit_sep('inc', ch)
			out.append(tok)
			last_tok_kind, last_tok_val = 'inc', tok
			i += 2
			continue
		if ch == '(':
			paren_control.append(last_tok_kind == 'id' and last_tok_val in JS_CONTROL_PAREN_KEYWORDS)
		elif ch == '{' and tpl_braces:
			tpl_braces[-1] += 1
		elif ch == '}' and tpl_braces:
			tpl_braces[-1] -= 1
		emit_sep('punct', ch)
		out.append(ch)
		if ch == ')':
			is_ctrl = paren_control.pop() if paren_control else False
			last_tok_kind, last_tok_val = ('op' if is_ctrl else 'close'), ch
		elif ch == ']':
			last_tok_kind, last_tok_val = 'close', ch
		elif ch == '}':
			last_tok_kind, last_tok_val = 'block_close', ch
		else:
			last_tok_kind, last_tok_val = 'op', ch
		i += 1
	return ''.join(out).strip()


def minify_js(text):
	"""ASI-safe zero-dependency JS minifier preserving LuCI 'require ...' prologues."""
	lines = text.replace('\r\n', '\n').split('\n')
	prologue = []
	idx = 0
	while idx < len(lines):
		stripped = lines[idx].strip()
		if not stripped:
			idx += 1
			continue
		if JS_PROLOGUE_RE.fullmatch(stripped):
			prologue.append(stripped)
			idx += 1
			continue
		break
	body = _minify_js_body('\n'.join(lines[idx:]))
	parts = prologue + ([body] if body else [])
	return ('\n'.join(parts) + '\n') if parts else ''


def minify_asset(rel_posix, raw):
	suffix = Path(rel_posix).suffix.lower()
	text = raw.decode('utf-8')
	if suffix == '.css':
		return minify_css(text).encode('utf-8')
	if suffix == '.js':
		return minify_js(text).encode('utf-8')
	return raw


def archive(items, dir_prefix='./'):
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
				dir_name = dir_prefix + directory.lstrip('./') if dir_prefix else directory.lstrip('./')
				info = tarfile.TarInfo(dir_name)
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


def bundle_asset(package_dir, source_dir, suffix, filenames=None, minify=True):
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
	if minify:
		content = minify_asset('bundle' + suffix, content)
	return content


def build(out, minify=True, bundle=False):
	versions = package_versions()
	built_ipks = []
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
					if minify and should_minify(rel_posix):
						raw = minify_asset(rel_posix, raw)
					mode = 0o755 if is_executable(rel_posix) else 0o644
					files.append(('./' + rel_posix, raw, mode))
		for target, source in ASSET_BUNDLES.get(pkg, {}).items():
			files.append(('./' + target, bundle_asset(src, source, Path(target).suffix, minify=minify), 0o644))
		if pkg == 'luci-theme-maofan':
			for page, names in PAGE_BUNDLES.items():
				files.append((f'./www/luci-static/maofan/pages/{page}.js',
					bundle_asset(src, 'theme-pages', '.js', names, minify=minify), 0o644))
			files.append(('./usr/share/maofan/theme-version', (version + '\n').encode('ascii'), 0o644))
		for doc_name in LEGAL_DOCS:
			doc_path = ROOT / doc_name
			if doc_path.is_file():
				doc_bytes = doc_path.read_bytes().replace(b'\r\n', b'\n')
				files.append((f'./usr/share/doc/{pkg}/{doc_name}', doc_bytes, 0o644))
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
				'if command -v uci >/dev/null 2>&1; then\n'
				'  cur_upd="$(uci -q get maofan.main.update_url || true)"\n'
				'  case "$cur_upd" in\n'
				'    ""|*mao.fan/*|*huladabang/luci-theme-maofan*|https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest|https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest/)\n'
				'      uci set maofan.main.update_url=\'https://github.com/nichijoux/luci-theme-maofan/releases/latest\' >/dev/null 2>&1 || true\n'
				'      uci commit maofan >/dev/null 2>&1 || true\n'
				'      ;;\n'
				'  esac\n'
				'fi\n'
				'if command -v ubus >/dev/null 2>&1; then\n'
				'  rpc_schema="$(ubus -v list maofan 2>/dev/null)"\n'
				'  if ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"network_save"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"oui_icons"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"wifi_query"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"graph"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"scope"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"target"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"update_start"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"update_status"\' || \\\n'
				'    ! printf \'%s\\n\' "$rpc_schema" | grep -q \'"release_latest"\' || \\\n'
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
		built_ipks.append((f'{pkg}_{version}_all.ipk', result))
	checksums = ''.join(f'{hashlib.sha256(data).hexdigest()}  {name}\n' for name, data in sorted(built_ipks))
	checksum_bytes = checksums.encode('ascii')
	artifacts = dict(built_ipks)
	if bundle:
		version = next(iter(versions.values()))
		bundle_root = f'maofan-{version}'
		bundle_items = [
			(f'{bundle_root}/{name}', data, 0o644) for name, data in built_ipks
		]
		bundle_items.append((f'{bundle_root}/SHA256SUMS', checksum_bytes, 0o644))
		installer_path = ROOT / 'install.sh'
		if installer_path.is_file():
			bundle_items.append((
				f'{bundle_root}/install.sh',
				installer_path.read_bytes().replace(b'\r\n', b'\n'),
				0o755,
			))
		for doc_name in LEGAL_DOCS:
			doc_path = ROOT / doc_name
			if doc_path.is_file():
				bundle_items.append((
					f'{bundle_root}/{doc_name}',
					doc_path.read_bytes().replace(b'\r\n', b'\n'),
					0o644,
				))
		artifacts[f'maofan_{version}_all-bundle.tar.gz'] = archive(bundle_items, dir_prefix='')

	# Finish generating and writing every file before replacing the previous
	# release. Publish the manifest last. Never sweep a shared directory of IPKs.
	artifacts['SHA256SUMS'] = checksum_bytes
	out.mkdir(parents=True, exist_ok=True)
	with tempfile.TemporaryDirectory(dir=out, prefix='.maofan-') as stage:
		for name, data in artifacts.items():
			(Path(stage) / name).write_bytes(data)
		for name, data in artifacts.items():
			(Path(stage) / name).replace(out / name)
			if name != 'SHA256SUMS':
				print(name, len(data))

	for path in out.iterdir():
		if path.name in artifacts or path.is_symlink() or not path.is_file():
			continue
		pkg, _, suffix = path.name.partition('_')
		if pkg in versions and re.fullmatch(r'\d+\.\d+\.\d+-r\d+_all\.ipk', suffix):
			path.unlink()
		elif bundle and re.fullmatch(r'maofan_\d+\.\d+\.\d+-r\d+_all-bundle\.tar\.gz', path.name):
			path.unlink()


def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('--out', type=Path, default=ROOT / 'dist', help='output directory (default: dist)')
	parser.add_argument('--no-minify', action='store_true', help='skip CSS/JS minification for debugging')
	parser.add_argument('--bundle', action='store_true', help='also emit reproducible all-in-one release tar.gz bundle')
	args = parser.parse_args()
	try:
		build(args.out, minify=not args.no_minify, bundle=args.bundle)
	except (ValueError, OSError) as error:
		parser.exit(1, f'Build failed: {error}\n')


if __name__ == '__main__':
	main()
