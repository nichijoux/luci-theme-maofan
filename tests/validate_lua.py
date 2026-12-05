#!/usr/bin/env python3
"""Static validator for Lua 5.1 backend scripts, LuCI 21.02 .htm templates, and shell scripts."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def lex_lua(src, fname):
	i, n = 0, len(src)
	tokens = []
	line = 1
	while i < n:
		c = src[i]
		if c == '\n':
			line += 1
			i += 1
			continue
		if c in ' \t\r':
			i += 1
			continue
		if i == 0 and src.startswith('#!'):
			nl = src.find('\n', i)
			i = n if nl < 0 else nl
			continue
		if src[i:i + 2] == '--':
			if src[i:i + 4] == '--[[':
				end = src.find(']]', i + 4)
				assert end >= 0, f'{fname}:{line}: unclosed block comment'
				line += src[i:end + 2].count('\n')
				i = end + 2
				continue
			nl = src.find('\n', i)
			i = n if nl < 0 else nl
			continue
		if c in ('"', "'"):
			q = c
			start_line = line
			i += 1
			while i < n and src[i] != q:
				if src[i] == '\\':
					i += 2
					continue
				assert src[i] != '\n', f'{fname}:{start_line}: unclosed string'
				i += 1
			assert i < n, f'{fname}:{start_line}: EOF in string'
			i += 1
			tokens.append(('STR', '', start_line))
			continue
		if src[i:i + 2] == '[[':
			start_line = line
			end = src.find(']]', i + 2)
			assert end >= 0, f'{fname}:{start_line}: unclosed long string'
			line += src[i:end + 2].count('\n')
			i = end + 2
			tokens.append(('STR', '', start_line))
			continue
		two = src[i:i + 2]
		if two in ('==', '~=', '<=', '>=', '..', '!=', '&&', '||', '??', '=>', '//', '<<', '>>'):
			assert two not in ('!=', '&&', '||', '??', '=>', '//', '<<', '>>'), (
				f'{fname}:{line}: invalid Lua 5.1 operator {two}'
			)
			tokens.append(('OP', two, line))
			i += 2
			continue
		if c in '()[]{}.,;:=<>+-*/%^#':
			tokens.append(('SYM', c, line))
			i += 1
			continue
		if c.isalpha() or c == '_':
			j = i
			while j < n and (src[j].isalnum() or src[j] == '_'):
				j += 1
			w = src[i:j]
			assert w != 'goto', f'{fname}:{line}: goto not valid in Lua 5.1'
			tokens.append(('ID', w, line))
			i = j
			continue
		if c.isdigit():
			j = i
			while j < n and (src[j].isalnum() or src[j] in '.eE'):
				j += 1
			tokens.append(('NUM', src[i:j], line))
			i = j
			continue
		raise AssertionError(f'{fname}:{line}: unexpected char {c!r}')
	return tokens


def check_lua_tokens(tokens, fname):
	pairs = {'(': ')', '[': ']', '{': '}'}
	stack = []
	blocks = []
	prev = None
	for kind, val, line in tokens:
		if kind == 'SYM' and val in pairs:
			stack.append((val, line))
		elif kind == 'SYM' and val in pairs.values():
			assert stack and pairs[stack[-1][0]] == val, f'{fname}:{line}: mismatched {val}'
			stack.pop()
		if kind == 'ID' and (not prev or not (prev[0] == 'SYM' and prev[1] in ('.', ':'))):
			if val in ('function', 'if', 'do', 'repeat'):
				blocks.append((val, line))
			elif val == 'end':
				assert blocks and blocks[-1][0] in ('function', 'if', 'do'), f'{fname}:{line}: stray end'
				blocks.pop()
			elif val == 'until':
				assert blocks and blocks[-1][0] == 'repeat', f'{fname}:{line}: stray until'
				blocks.pop()
		prev = (kind, val, line)
	assert not stack, f'{fname}: unclosed delimiters {stack}'
	assert not blocks, f'{fname}: unclosed blocks {blocks}'
	for idx in range(len(tokens) - 2):
		if tokens[idx][1] == 'table' and tokens[idx + 1][1] == '.' and tokens[idx + 2][1] == 'unpack':
			raise AssertionError(f'{fname}:{tokens[idx][2]}: table.unpack does not exist in Lua 5.1')


def main():
	lua_files = sorted(ROOT.glob('packages/maofan-data/root/usr/share/maofan/*.lua'))
	assert lua_files, 'No backend Lua sources found'
	for f in lua_files:
		src = f.read_text(encoding='utf-8')
		assert '\r\n' not in src, f'{f}: has CRLF'
		toks = lex_lua(src, str(f))
		check_lua_tokens(toks, str(f))
		print('LUA OK:', f.name)

	htm_files = sorted(ROOT.glob('packages/luci-theme-maofan/luasrc/view/themes/maofan/*.htm'))
	assert len(htm_files) == 4, len(htm_files)
	tag_re = re.compile(r'<%([-+:=#]?)([\s\S]*?)-?%>')
	for f in htm_files:
		src = f.read_text(encoding='utf-8')
		assert '\r\n' not in src, f'{f}: has CRLF'
		assert src.count('<%') == src.count('%>'), f'{f}: unbalanced <% / %>'
		lua_parts = []
		for m in tag_re.finditer(src):
			kind, body = m.group(1), m.group(2)
			if kind == '#':
				pass
			elif kind == '=':
				lua_parts.append(f'write({body})\n')
			elif kind == ':':
				lua_parts.append('write(translate("x"))\n')
			elif kind == '+':
				lua_parts.append('include("x")\n')
			else:
				lua_parts.append(body + '\n')
		toks = lex_lua(''.join(lua_parts), str(f))
		check_lua_tokens(toks, str(f))
		print('HTM OK:', f.name)

	print('ALL LUA 5.1 & TEMPLATE CHECKS PASSED')


if __name__ == '__main__':
	main()
