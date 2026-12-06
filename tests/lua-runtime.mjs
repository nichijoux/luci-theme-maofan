// Shared Lua 5.1 runtime bridge. Set LUA51 to a compatible executable, or install
// Python's lupa package with its lua51 binding. Missing runtimes fail explicitly.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const probe = 'assert(_VERSION == "Lua 5.1", "Lua 5.1 required"); print(_VERSION)';
const lupaProbe = 'from lupa.lua51 import LuaRuntime; r = LuaRuntime(); assert r.eval("_VERSION") == "Lua 5.1"';
const lupaRun = `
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
const discovered = new Map();

function runtime(env) {
	const key = JSON.stringify([env.LUA51, env.PYTHON, env.PATH, env.Path]);
	if (discovered.has(key)) return discovered.get(key);
	for (const command of [...new Set([env.LUA51, 'lua5.1', 'lua51', 'lua', 'luajit'].filter(Boolean))]) {
		const check = spawnSync(command, ['-e', probe], { env, encoding: 'utf8', timeout: 10000, windowsHide: true });
		if (!check.error && check.status === 0 && check.stdout.includes('Lua 5.1')) {
			const found = { command, prefix: [] };
			discovered.set(key, found);
			return found;
		}
	}
	for (const command of [...new Set([env.PYTHON, 'python', 'python3'].filter(Boolean))]) {
		const check = spawnSync(command, ['-c', lupaProbe], { env, encoding: 'utf8', timeout: 10000, windowsHide: true });
		if (!check.error && check.status === 0) {
			const found = { command, prefix: ['-c', lupaRun] };
			discovered.set(key, found);
			return found;
		}
	}
	throw new Error('Lua 5.1 runtime required: set LUA51 to lua5.1/lua51/LuaJIT, add it to PATH, or install Python lupa with its lua51 binding (python -m pip install lupa).');
}

// Returns the normal spawnSync result: { status, stdout, stderr, error, ... }.
// script accepts a filesystem path or file URL. args are exposed as Lua arg[1..n].
// options accepts spawnSync options; defaults are UTF-8 output and a 30s timeout.
export function runLua(script, args = [], options = {}) {
	const env = options.env ?? process.env;
	const selected = runtime(env);
	const filename = script instanceof URL ? fileURLToPath(script) : String(script);
	return spawnSync(selected.command, [...selected.prefix, filename, ...args.map(String)], {
		encoding: 'utf8', timeout: 30000, windowsHide: true, ...options, env
	});
}
