#!/usr/bin/env python3
"""Keep new source modules small and prevent existing large files from growing."""
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_LIMIT = 1200
SOURCE_TYPES = {'.c', '.css', '.htm', '.js', '.lua', '.mjs', '.py', '.sh'}
LEGACY_LIMITS = {
	'packages/luci-app-maofan/htdocs/luci-static/resources/maofan/dashboard.js': 1719,
	'packages/luci-theme-maofan/htdocs/luci-static/maofan/bootstrap.css': 2629,
}


def main():
	oversized = []
	for path in sorted((ROOT / 'packages').rglob('*')):
		if not path.is_file() or path.suffix not in SOURCE_TYPES or 'vendor' in path.relative_to(ROOT).parts:
			continue
		name = path.relative_to(ROOT).as_posix()
		limit = LEGACY_LIMITS.get(name, DEFAULT_LIMIT)
		lines = len(path.read_bytes().splitlines())
		if lines > limit:
			oversized.append(f'{name}: {lines} lines, limit {limit}')
	if oversized:
		print('\n'.join(oversized))
		return 1
	print('Package source file sizes are within their limits.')
	return 0


if __name__ == '__main__':
	raise SystemExit(main())
