#!/usr/bin/env python3
"""Synchronize the core test runtime and check non-vendor JavaScript syntax."""
from pathlib import Path
import argparse
import importlib.util
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument('--check', action='store_true', help='verify core-runtime.mjs without writing it')
	args = parser.parse_args()
	core = ROOT / 'packages/luci-app-maofan/htdocs/luci-static/resources/maofan/core.js'
	source = core.read_text(encoding='utf-8').replace("'require baseclass';", '')
	source, count = re.subn(r'return\s+baseclass\.extend\(\s*(\{[\s\S]*?\})\s*\)\s*;',
		r'export default \1;', source)
	if count != 1:
		parser.exit(1, 'Cannot locate the core baseclass export\n')
	runtime = ROOT / 'tests/core-runtime.mjs'
	failed = False
	if args.check:
		if not runtime.exists() or runtime.read_text(encoding='utf-8') != source:
			print('tests/core-runtime.mjs is out of sync; run python3 scripts/check-js.py')
			failed = True
	else:
		runtime.write_text(source, encoding='utf-8', newline='\n')

	spec = importlib.util.spec_from_file_location('maofan_build', ROOT / 'scripts/build-ipk.py')
	builder = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(builder)
	ignored = {'vendor', 'node_modules', '.git'}
	paths = sorted(p for p in ROOT.rglob('*.js') if not ignored.intersection(p.relative_to(ROOT).parts))
	with tempfile.TemporaryDirectory(prefix='maofan-js-') as directory:
		bundles = []
		theme = ROOT / 'packages/luci-theme-maofan'
		if (theme / 'src/theme').is_dir():
			bundles.append(('theme.raw.js', builder.bundle_asset(theme, 'theme', '.js', minify=False)))
			bundles.append(('theme.min.js', builder.bundle_asset(theme, 'theme', '.js', minify=True)))
		for page, names in builder.PAGE_BUNDLES.items():
			base = theme / 'src/theme-pages'
			if not base.exists():
				# During the Wave 2A move, check the assembled legacy fragments too.
				base = theme / 'src/theme'
			if not all((base / name).is_file() for name in names):
				parser.exit(1, f'Missing sources for pages/{page}.js\n')
			if base.name == 'theme-pages':
				bundles.append((f'pages/{page}.raw.js', builder.bundle_asset(theme, base.name, '.js', names, minify=False)))
				bundles.append((f'pages/{page}.min.js', builder.bundle_asset(theme, base.name, '.js', names, minify=True)))
			else:
				bundles.append((f'pages/{page}.raw.js', b'(function() {\n"use strict";\n' +
					b''.join((base / name).read_bytes().replace(b'\r\n', b'\n') for name in names) + b'})();\n'))
		for path in sorted((ROOT / 'packages').rglob('*.js')):
			rel = path.relative_to(ROOT)
			if 'htdocs' in rel.parts and 'vendor' not in rel.parts:
				bundles.append(('min/' + rel.as_posix(), builder.minify_asset(rel.as_posix(), path.read_bytes().replace(b'\r\n', b'\n'))))
		for name, content in bundles:
			path = Path(directory) / name
			path.parent.mkdir(parents=True, exist_ok=True)
			path.write_bytes(content)
			paths.append(path)
		paths.append(runtime)
		try:
			for path in paths:
				result = subprocess.run(['node', '--check', str(path)], capture_output=True, text=True)
				if result.returncode:
					print(result.stderr.strip())
					failed = True
		except FileNotFoundError:
			parser.exit(1, 'node is required for JavaScript syntax checks\n')
	if not failed:
		print(f'Core runtime is synchronized; {len(paths)} JavaScript syntax checks passed.')
	return int(failed)


if __name__ == '__main__':
	raise SystemExit(main())
