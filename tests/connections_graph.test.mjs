import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const base = new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/', import.meta.url);
const core = new Function('baseclass', readFileSync(new URL('core.js', base), 'utf8'))({ extend: x => x });
const graph = new Function('baseclass', 'core', 'dom', readFileSync(new URL('connections_graph.js', base), 'utf8'))(
	{ extend: x => x }, core, {});
test('LuCI view forwards graph grouping, range and exact drilldown keys through RPC', () => {
	const source = readFileSync(new URL('../view/maofan/overview.js', base), 'utf8');
	let api;
	const view = new Function('view', 'rpc', 'ui', 'dashboard', 'E', source)(
		{ extend: x => x }, { declare: definition => (...args) => ({ definition, args }) }, {},
		{ mount: (_, value) => { api = value; } }, () => ({}));
	view.render(null);
	const result = api.connections({ ip: 'aa:bb:cc:00:00:01', proto: 'tcp', state: 'connecting', q: 'HTTPS',
		limit: 200, graph: 'port', scope: 'all', target: '[2001:4860::8888]:443' });
	assert.deepEqual(result.definition.params, ['ip', 'proto', 'state', 'q', 'limit', 'graph', 'scope', 'target']);
	assert.deepEqual(result.args, ['aa:bb:cc:00:00:01', 'tcp', 'connecting', 'HTTPS', 200, 'port', 'all', '[2001:4860::8888]:443']);
});

const candidates = [
	{ key: 'a', count: 10, bytes: 200, rx_rate: 1, tx_rate: 1 },
	{ key: 'b', count: 30, bytes: 100, rx_rate: 3, tx_rate: 0 },
	{ key: 'c', count: 20, bytes: 300, rx_rate: 2, tx_rate: 0 }
];

test('graph retains watched node membership and slots despite changing ranks', () => {
	const initial = graph.stableSlots([], candidates, 2, true, 'count');
	assert.deepEqual(initial, ['b', 'c']);
	const next = candidates.map(n => ({ ...n, count: n.key === 'a' ? 1000 : 1 }));
	assert.deepEqual(graph.stableSlots(initial, next, 2, false, 'count'), ['b', 'c']);
	assert.deepEqual(graph.stableSlots(initial, next, 2, true, 'count'), ['a', 'b']);
	assert.deepEqual(graph.stableSlots(['b', 'c'], [candidates[0], candidates[2]], 2, false, 'rate'), ['a', 'c']);
	assert.deepEqual(graph.stableSlots(['b', 'c'], [candidates[2]], 2, false, 'rate'), [null, 'c']);
});

test('explicit sorting supports count, rate and byte metrics with deterministic ties', () => {
	assert.deepEqual(graph.stableSlots([], candidates, 3, true, 'count'), ['b', 'c', 'a']);
	assert.deepEqual(graph.stableSlots([], candidates, 3, true, 'rate'), ['b', 'c', 'a']);
	assert.deepEqual(graph.stableSlots([], candidates, 3, true, 'bytes'), ['c', 'a', 'b']);
	assert.deepEqual(graph.stableSlots([], candidates.slice().reverse().map(n => ({ ...n, count: 1 })), 3, true, 'count'), ['a', 'b', 'c']);
});

test('one relation may expose both traffic directions and pending/closing sessions', () => {
	assert.deepEqual(graph.channels({ count: 10, rx_rate: 10, tx_rate: 20, connecting: 2, closing: 3, established: 5 })
		.map(c => c.kind), ['down', 'up', 'connecting', 'closing']);
	assert.deepEqual(graph.channels({ count: 1, rx_rate: 0, tx_rate: 0, established: 1 }).map(c => c.kind), ['idle']);
	assert.deepEqual(graph.channels({ count: 1, connecting: 1 }).map(c => c.kind), ['connecting']);
	assert.deepEqual(graph.channels({ count: 1, closing: 1 }).map(c => c.kind), ['closing']);
	assert.ok(graph.widthFor(100, 100) > graph.widthFor(1, 100));
	assert.ok(Number.isFinite(graph.widthFor(0, 0)));
});

test('sparse source columns stay near the initial viewport instead of centering off-screen', () => {
	const singleY = graph.slotY(0, 1, 12);
	assert.ok(singleY >= 100 && singleY <= 200, 'single source against 12 targets stays in initial viewport: ' + singleY);
	const twoSecondY = graph.slotY(1, 2, 12);
	assert.ok(twoSecondY <= 260, 'second of two sources stays visible near top: ' + twoSecondY);
	assert.ok(graph.slotY(7, 8, 12) > 550, 'dense columns still distribute across the full scene height');
});

test('standalone connections_graph LuCI view declares RPC and forwards query parameters', () => {
	const source = readFileSync(new URL('../view/maofan/connections_graph.js', base), 'utf8');
	let mountedApi, mountedInitial;
	const fakeWindow = { location: { search: '?ip=aa%3Abb%3Acc%3A00%3A00%3A02&proto=tcp&graph=port&scope=all' } };
	const view = new Function('view', 'rpc', 'graphPage', 'E', 'window', source)(
		{ extend: x => x },
		{ declare: definition => (...args) => ({ definition, args }) },
		{ mount: (_, api, initial) => { mountedApi = api; mountedInitial = initial; } },
		() => ({}),
		fakeWindow
	);
	view.render();
	assert.deepEqual(mountedInitial, { ip: 'aa:bb:cc:00:00:02', proto: 'tcp', graph: 'port', scope: 'all' });
	const result = mountedApi.connections({ ip: 'aa:bb:cc:00:00:02', proto: 'tcp', state: '', q: '', limit: 200, graph: 'port', scope: 'all', target: '' });
	assert.deepEqual(result.definition.params, ['ip', 'proto', 'state', 'q', 'limit', 'graph', 'scope', 'target']);
	assert.deepEqual(result.args, ['aa:bb:cc:00:00:02', 'tcp', '', '', 200, 'port', 'all', '']);
});
