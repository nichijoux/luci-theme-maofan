// Run backend regression fixtures with a real Lua 5.1 runtime, including lupa.lua51.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const probe = 'assert(_VERSION == "Lua 5.1"); print(_VERSION)';
const pythonProbe = 'from lupa.lua51 import LuaRuntime; assert LuaRuntime().eval("_VERSION") == "Lua 5.1"';
const pythonRunner = `
import sys
from lupa.lua51 import LuaRuntime
lua = LuaRuntime(unpack_returned_tuples=True)
assert lua.eval('_VERSION') == 'Lua 5.1'
arguments = lua.table()
for index, value in enumerate(sys.argv[1:]):
    arguments[index] = value
lua.globals().arg = arguments
lua.execute('assert(loadfile(arg[0]))()')
`;
let selected;

function discover() {
	for (const command of [...new Set([process.env.LUA51, 'lua5.1', 'lua51', 'lua', 'luajit'].filter(Boolean))]) {
		const check = spawnSync(command, ['-e', probe], { encoding: 'utf8', timeout: 10000, windowsHide: true });
		if (!check.error && check.status === 0 && check.stdout.includes('Lua 5.1'))
			return { command, prefix: [] };
	}
	for (const command of [...new Set([process.env.PYTHON, 'python', 'python3'].filter(Boolean))]) {
		const check = spawnSync(command, ['-c', pythonProbe], { encoding: 'utf8', timeout: 10000, windowsHide: true });
		if (!check.error && check.status === 0)
			return { command, prefix: ['-c', pythonRunner] };
	}
	throw new Error('Lua 5.1 required: set LUA51, or set PYTHON to an interpreter with lupa.lua51 installed.');
}

export function runLua(script, args = [], options = {}) {
	selected ||= discover();
	const filename = script instanceof URL ? fileURLToPath(script) : String(script);
	return spawnSync(selected.command, [...selected.prefix, filename, ...args.map(String)], {
		encoding: 'utf8', timeout: 30000, windowsHide: true, ...options
	});
}
