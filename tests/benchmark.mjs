// node tests/benchmark.mjs [checkout ...] — no router or live traffic needed.
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runLua } from './lua-runtime.mjs';
import { openBrowser, removeProfileDir } from './browser-runtime.mjs';

function measure(modules, dispatcher) {
	const scope = { baseclass: { extend: value => value } };
	for (const [name, source] of Object.entries(modules))
		scope[name] = new Function(...Object.keys(scope), source)(...Object.values(scope));
	const rows = document.createElement('tbody');
	document.body.appendChild(document.createElement('table')).appendChild(rows);
	const entries = Array.from({ length: 200 }, (_, i) => ({
		proto: 'tcp', state: 'ESTABLISHED', device_name: 'Laptop', service: 'HTTPS',
		src_ip: '192.168.1.10', src_port: 40000 + i, dst_ip: '203.0.113.' + i,
		dst_port: 443, timeout: 600, bytes: 4096 * (i + 1)
	}));
	const targets = Array.from({ length: 512 }, (_, i) => ({ key: 'ip-' + i, count: i * 71 % 251 }));
	const slots = scope.graph.stableSlots([], targets, 12, true, 'count');
	// Time synchronous JS/DOM work, excluding layout, RPC and fixture generation.
	function median(repeats, fn) {
		const times = [];
		for (let round = 0; round < 9; round++) {
			const start = performance.now();
			let n = 0;
			do {
				for (let j = 0; j < repeats; j++) fn(j);
				n += repeats;
			} while (performance.now() - start < 12);
			if (round >= 2) times.push((performance.now() - start) / n);
		}
		return +times.sort((a, b) => a - b)[3].toFixed(5);
	}
	function refresh(changes) {
		const samples = Array.from({ length: 20 }, (_, j) => entries.map((e, i) => ({
			...e, timeout: i < changes ? e.timeout - j : e.timeout
		})));
		const result = median(samples.length, j => scope.ui.renderRows(rows, samples[j]));
		if (rows.rows.length !== 200 || rows.rows[0].cells[4].textContent !== (changes ? '581 秒' : '600 秒'))
			throw new Error('incorrect row update');
		return result;
	}
	// Replay one LuCI insertion batch with real, connected DOM nodes. Only
	// the observer delivery and animation frame are driven synchronously.
	const host = document.body.appendChild(document.createElement('div'));
	const addedNodes = Array.from({ length: 2048 }, () => host.appendChild(document.createElement('div')));
	const records = [{ type: 'childList', target: host, addedNodes }];
	const dispatch = new Function('MutationObserver', 'requestAnimationFrame', dispatcher +
		'return function(records) { queueLuciMutations(records); flushLuciMutations(); };')(undefined, () => 1);
	let roots;
	document.addEventListener('mf:luci-mutations', e => { roots = e.detail.roots; });
	const batch = median(1, () => dispatch(records));
	if (roots.length !== addedNodes.length) throw new Error('missing mutation roots');
	return {
		batch_2048_ms: batch,
		unchanged_ms: refresh(0), ten_timeouts_ms: refresh(10), all_timeouts_ms: refresh(200),
		stable_slots_ms: median(500, () => scope.graph.stableSlots(slots, targets, 12, false, 'count'))
	};
}

const args = process.argv.slice(2);
const backend = args[0] === '--backend';
if (backend) args.shift();
const browser = !backend && process.env.MAOFAN_TEST_BROWSER;
const modes = backend ? ['graph', 'legacy', 'churn', 'accounting', 'count', 'history'] : ['graph'];
for (const cwd of (args.length ? args : ['.']).map(path => resolve(path))) {
	for (const mode of modes) {
		const result = runLua(new URL('./connections_graph_backend.test.lua', import.meta.url), ['benchmark', mode], { cwd, timeout: 120000 });
		assert.ifError(result.error);
		assert.equal(result.status, 0, result.stderr);
		console.log(cwd, 'Lua 5.1', JSON.stringify(JSON.parse(result.stdout)));
	}
	if (!browser) continue;
	const base = join(cwd, 'packages/luci-app-maofan/htdocs/luci-static/resources/maofan');
	const modules = { core: 'core', dom: 'dom', ui: 'connections_ui', graph: 'connections_graph' };
	for (const name in modules) modules[name] = readFileSync(join(base, modules[name] + '.js'), 'utf8');
	const shell = readFileSync(join(cwd, 'packages/luci-theme-maofan/src/theme/shell.js'), 'utf8');
	const dispatcher = shell.slice(shell.indexOf('var luciContainerListeners'), shell.indexOf('mountThemeLegacyIcons('));
	const profile = mkdtempSync(join(tmpdir(), 'maofan-bench-'));
	let runtime;
	try {
		runtime = await openBrowser({ browser, profile, width: 1280, height: 860, url: 'about:blank' });
		console.log('Browser', await runtime.evaluate('(' + measure + ')(...' + JSON.stringify([modules, dispatcher]) + ')'));
	} finally {
		await runtime?.close();
		await removeProfileDir(profile);
	}
}
