import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-app-maofan/', import.meta.url);
const resources = new URL('htdocs/luci-static/resources/maofan/', base);
const modules = Object.fromEntries(readdirSync(resources).filter(name => name.endsWith('.js'))
	.map(name => [name.slice(0, -3), readFileSync(new URL(name, resources), 'utf8')]));
const cssBase = new URL('src/dashboard/', base);
const css = readdirSync(cssBase).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL(name, cssBase), 'utf8')).join('\n');

function fixture(mode) {
	return `
const modules = ${JSON.stringify(modules)};
const cache = new Map();
function load(name) {
	if (cache.has(name)) return cache.get(name);
	const scope = { baseclass: { extend: value => value } };
	for (const match of modules[name].matchAll(/'require maofan\\.([\\w_]+) as (\\w+)';/g))
		scope[match[2]] = load(match[1]);
	const value = new Function(...Object.keys(scope), modules[name])(...Object.values(scope));
	cache.set(name, value); return value;
}
function check(value, message) { if (!value) throw Error(message); }
(async () => {
	const icons = load('icons'), format = load('format'), controls = load('dashboard_controls').create();
	const root = document.getElementById('root');
	const entries = Array.from({ length: 30 }, (_, i) => ({
		proto: i % 2 === 0 ? 'tcp' : 'udp',
		state: i % 3 === 0 ? 'ESTABLISHED' : 'TIME_WAIT',
		device_name: i % 2 === 0 ? '路由器自身' : 'HP-FnOS',
		src_ip: '192.168.31.' + (1 + (i % 10)),
		src_port: 40000 + i,
		dst_ip: '203.0.113.' + (10 + i),
		dst_port: i % 2 === 0 ? 443 : 53,
		service: i % 2 === 0 ? 'HTTPS' : 'DNS',
		timeout: 120 + i,
		bytes: 4096 * (i + 1)
	}));
	let requests = [], waiting = null, slow = false;
	const graphData = {
		devices: Array.from({ length: 10 }, (_, i) => ({ key: 'device-' + i, ip: '192.168.31.' + (i + 2), name: '设备 ' + i,
			count: 80 - i, bytes: 100000, rx_rate: (10 - i) * 10000, tx_rate: i * 200, established: 70, connecting: 3, closing: 7 })),
		targets: Array.from({ length: 15 }, (_, i) => ({ key: '8.8.0.' + (i + 1), label: '8.8.0.' + (i + 1),
			count: 50, device_count: 2, protocols: ['TCP:443 HTTPS', 'UDP:443 QUIC'], bytes: 20000,
			rx_rate: (15 - i) * 2000, tx_rate: 200, established: 40, connecting: 4, closing: 6 })),
		edges: Array.from({ length: 30 }, (_, i) => ({ source: 'device-' + (i % 2 === 0 ? 0 : (i % 9 + 1)), target: '8.8.0.' + (Math.floor(i / 2) + 1),
			count: 25, bytes: 10000, rx_rate: (30 - i) * 1000, tx_rate: 100, established: 20, connecting: 2, closing: 3 })),
		ignored: 7, excluded: 9, device_count: 10, target_count: 15, accounting: true, sampled: true
	};
	const api = {
		connections: async opts => {
			requests.push(opts);
			if (slow) await new Promise(resolve => { waiting = resolve; });
			return {
			summary: { total: 241, max: 65536, tcp: 121, tcp_established: 63, tcp_closing: 55, udp: 116, udp_assured: 9, other: 4 },
			devices: [
				{ is_router: true, name: '路由器自身', ip: '192.168.31.1', count: 121, tcp: 70, udp: 51 },
				{ mac: 'aa:bb:cc:00:00:02', name: 'HP-FnOS', ip: '192.168.31.10', count: 80, tcp: 40, udp: 40 },
				{ mac: 'aa:bb:cc:00:00:03', name: 'iPhone 16', ip: '192.168.31.20', count: 40, tcp: 11, udp: 25 }
			],
			matched: 750,
			filtered_summary: { total: 750, tcp: 700, udp: 50, tcp_established: 500, tcp_closing: 150 },
			graph: graphData,
			entries
		}; }
	};
	const modal = load('connections').createConnectionsModal(root, api, {
		...controls, icon: icons.icon, guessIcon: format.guessDeviceIcon
	});
	modal.open('');
	await new Promise(resolve => setTimeout(resolve, 60));

	const button = text => Array.from(root.querySelectorAll('button')).find(b => b.textContent.trim() === text);
	const tick = () => new Promise(resolve => setTimeout(resolve, 30));
	const graphMode = ${JSON.stringify(mode)}.startsWith('graph');
	if (!graphMode) button('连接列表').click();
	const backdrop = root.querySelector('.mf-overlay-backdrop');
	const dialog = root.querySelector('.mf-modal');
	const body = root.querySelector('.mf-cm-body');
	const tableWrap = root.querySelector('.mf-cm-table-wrap');
	const footer = root.querySelector('.mf-cm-footer');
	const tbody = tableWrap.querySelector('tbody');
	const rows = tbody.rows;
	check(rows.length === (graphMode ? 0 : 30), 'materialize all rows only when the table is visible');
	check(getComputedStyle(backdrop).touchAction !== 'none', 'backdrop must not block descendant touch scrolling');

	const dialogRect = dialog.getBoundingClientRect();
	const footerRect = footer.getBoundingClientRect();
	check(dialogRect.left >= -1 && dialogRect.right <= window.innerWidth + 1, 'dialog must stay inside the visible viewport');
	const closeRect = root.querySelector('[aria-label="关闭"]').getBoundingClientRect();
	check(closeRect.right <= window.innerWidth && closeRect.left >= 0, 'close action must remain on screen');
	check(footerRect.height >= 24 && footerRect.bottom <= dialogRect.bottom + 1, 'footer must stay fully visible inside modal');

	if (graphMode) {
		check(!root.querySelector('.mf-cg').hidden && tableWrap.hidden, 'graph is the default view');
		check(root.querySelector('.mf-cm-val').textContent === '700', 'summary cards reflect matched connections');
		check(root.querySelectorAll('.mf-cg-node.is-source').length === 8, 'device display is bounded');
		check(root.querySelectorAll('.mf-cg-node.is-target').length === 12, 'target display is bounded');
		check(root.querySelector('.mf-cg-summary').textContent.includes('其余 3 个目标'), 'folded targets are counted');
		check(root.querySelector('.mf-cg-summary').textContent.includes('回环 7 条'), 'ignored traffic is counted');
		for (const kind of ['down', 'up', 'connecting', 'closing'])
			check(root.querySelector('.mf-cg-edge.is-' + kind), 'renders ' + kind + ' channel');
		check(Number(getComputedStyle(root.querySelector('.mf-cg-labels')).zIndex) > Number(getComputedStyle(root.querySelector('.mf-cg-links')).zIndex), 'rate labels stay above every path without SVG text stretching');
		const watched = root.querySelector('.mf-cg-node.is-source');
		const watchedKey = watched.dataset.key, watchedTop = watched.style.top;
		watched.focus();
		watched.dispatchEvent(new Event('pointerenter'));
		check(root.querySelector('.mf-cg-node.is-dimmed'), 'hover and keyboard focus dim unrelated nodes');
		graphData.devices[9].rx_rate = 99999999;
		graphData.devices.reverse(); graphData.targets.reverse();
		button('刷新').click(); await tick();
		check(root.querySelector('.mf-cg-node[data-key="' + watchedKey + '"]') === watched, 'refresh reuses node DOM');
		check(!rows.length, 'background graph updates do not rebuild a hidden table');
		check(watched.style.top === watchedTop && document.activeElement === watched, 'refresh retains slot and focus');
		button('重新排序').click();
		check(root.querySelector('.mf-cg-node[data-key="device-9"]').style.top === watchedTop, 'manual sorting promotes a busy new device');
		const callCount = requests.length;
		button('按连接数').click();
		check(requests.length === callCount && root.querySelector('.mf-cg-width-note').textContent === '线宽=连接数', 'width changes locally');
		button('按流量').click();
		check(root.querySelector('.mf-cg-width-note').textContent === '线宽=流量', 'traffic width legend updates');
		button('IP:端口').click(); await tick();
		check(requests.at(-1).graph === 'port', 'port aggregation reaches API');
		button('/24 网段').click(); await tick();
		check(requests.at(-1).graph === 'subnet', 'subnet aggregation reaches API');
		button('含内网').click(); await tick();
		check(requests.at(-1).scope === 'all', 'scope reaches shared API');
		root.querySelector('.mf-cg-node.is-source').click(); await tick();
		check(requests.at(-1).ip.startsWith('device-'), 'device node filters source');
		check(root.querySelector('.mf-cg-standalone').getAttribute('href').includes('ip=device-'), 'standalone link carries filtered device');
		root.querySelector('.mf-cm-chip').click(); await tick();
		const edge = root.querySelector('.mf-cg-edge').closest('[role="button"]');
		check(edge && edge.tabIndex === 0 && edge.querySelectorAll('.mf-cg-edge').length === 4, 'channels share one keyboard target');
		check(root.querySelectorAll('.mf-cg-links [tabindex="0"]').length === root.querySelectorAll('.mf-cg-edge.is-down').length,
			'one tab stop per displayed relation');
		edge.focus();
		const first = graphData.edges[0];
		first.tx_rate = 0; first.closing = 0;
		button('刷新').click(); await tick();
		check(document.activeElement === edge && edge.querySelectorAll('.mf-cg-edge').length === 2, 'channel removal preserves focus');
		edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await tick();
		check(!tableWrap.hidden && root.querySelector('.mf-cg').hidden, 'keyboard edge activation drills into list');
		check(rows.length === 30, 'drilldown renders the entire connection list');
		check(requests.at(-1).target && requests.at(-1).ip, 'edge drilldown has exact source and target');
		check(!root.querySelector('.mf-cm-target-filter').hidden, 'drilldown shows removable target');
		check(document.activeElement === button('清除筛选'), 'keyboard drilldown keeps focus inside the visible modal');
		button('清除筛选').click(); await tick();
		check(requests.at(-1).target === '', 'target filter clears');
		button('关系图').click();
		button('暂停刷新').click();
		check(footer.textContent.includes('已暂停'), 'pause updates footer immediately');
		button('刷新').click(); await tick();
		check(button('继续刷新'), 'manual refresh preserves paused state');
		// A filter change while a previous request is in flight must queue a new request.
		slow = true; button('刷新').click();
		button('TCP').click();
		const release = waiting; slow = false; release(); await tick();
		check(requests.at(-1).proto === 'tcp', 'in-flight filter change fetches latest criteria');
		graphData.accounting = false;
		button('刷新').click(); await tick();
		check(root.querySelector('.mf-cg-node-rate').textContent === '速率不可用', 'missing accounting is explicit');
		check(footer.textContent.includes('速率不可用'), 'missing accounting appears in footer');
		graphData.accounting = true; graphData.sampled = false;
		button('刷新').click(); await tick();
		check(root.querySelector('.mf-cg-node-rate').textContent === '速率采样中', 'first sample does not invent rate');
		graphData.sampled = true;
		const partialKey = root.querySelector('.mf-cg-node.is-source').dataset.key;
		const partial = graphData.devices.find(n => n.key === partialKey);
		partial.rx_rate = null; partial.tx_rate = 123;
		button('刷新').click(); await tick();
		check(root.querySelector('.mf-cg-node[data-key="' + partialKey + '"] .mf-cg-node-rate').textContent.includes('↓ —'), 'partial accounting preserves unknown direction');
		const scroller = root.querySelector('.mf-cg-viewport');
		check(scroller.clientHeight >= 200, 'graph has usable scroll viewport');
		if (!${JSON.stringify(mode)}.includes('mobile')) {
			check(scroller.clientHeight >= 320, 'desktop graph keeps generous viewport height: ' + scroller.clientHeight);
			const legendRect = root.querySelector('.mf-cg-bottom').getBoundingClientRect();
			check(legendRect.bottom <= footerRect.top + 2, 'graph legend stays visible above modal footer');
			const beforeExpand = scroller.clientHeight;
			button('放大画布').click();
			check(scroller.clientHeight >= beforeExpand + 100, 'expand canvas toggle gives substantially more graph height');
			button('显示概览').click();
			check(scroller.clientHeight === beforeExpand, 'collapsing canvas restores summary and filter bar');
		}
		check(dialog.scrollWidth <= dialog.clientWidth + 1, 'graph modal never overflows horizontally');
		if (${JSON.stringify(mode)}.includes('mobile')) {
			check(scroller.scrollWidth <= scroller.clientWidth + 1, 'narrow overview shows devices and targets together');
			const frame = scroller.getBoundingClientRect();
			for (const item of root.querySelectorAll('.mf-cg-node')) {
				const rect = item.getBoundingClientRect();
				check(rect.left >= frame.left && rect.right <= frame.right, 'mobile nodes fit in overview');
			}
			button('详细视图').click();
			check(scroller.scrollWidth > scroller.clientWidth, 'detailed graph scrolls horizontally');
			scroller.scrollLeft = 400;
			check(scroller.scrollLeft > 0, 'mobile targets can be reached by scrolling');
			button('适应宽度').click();
			check(scroller.scrollLeft === 0, 'fitting graph restores the overview');
		}
		graphData.devices = []; graphData.targets = []; graphData.edges = [];
		button('刷新').click(); await tick();
		check(!root.querySelector('.mf-cg-empty').hidden && !root.querySelector('.mf-cg-node'), 'empty graph removes stale nodes and gives filter guidance');
		modal.close();
		api.connections = async () => ({ summary: { total: 1 }, entries, matched: 30 });
		modal.open(); await tick();
		check(root.querySelector('.mf-cg-empty').textContent.includes('升级 maofan-data'), 'older backend has actionable fallback');
		button('连接列表').click();
		check(!tableWrap.hidden && rows.length === 30, 'older backend still supports connection list');
		const firstRow = rows[0], lastRow = rows[29];
		entries[0].timeout = 0; entries[0].bytes = 0;
		entries[1].dst_ip = '2001:db8::1'; entries[1].service = ''; entries[1].state = 'SYN_SENT';
		button('刷新').click(); await tick();
		check(rows[0] === firstRow && rows[29] === lastRow, 'refresh retains rows with only counter changes');
		check(firstRow.cells[4].textContent === '0 秒' && firstRow.cells[5].textContent === '—', 'zero counters replace old values');
		check(rows[1].cells[2].textContent === '[2001:db8::1]:53' && rows[1].cells[3].textContent === '连接中', 'endpoint, service and state update');
		entries.length = 0;
		button('刷新').click(); await tick();
		check(rows.length === 1 && rows[0].classList.contains('mf-cm-empty-row'), 'empty result clears prior rows');
		entries.push({ proto: 'icmp', src_ip: '::1', dst_ip: '::2' });
		button('刷新').click(); await tick();
		check(rows.length === 1 && rows[0].cells[0].textContent === 'ICMP', 'empty state recovers');
		modal.close();
		document.getElementById('result').textContent = JSON.stringify({ ok: true });
		return;
	}
	if (${JSON.stringify(mode)} === 'mobile') {
		check(dialog.scrollWidth <= dialog.clientWidth + 1, 'mobile modal must not overflow horizontally');
		check(body.scrollWidth <= body.clientWidth + 1, 'mobile modal body must not overflow horizontally');
		check(getComputedStyle(body).overflowY === 'auto', 'mobile modal body must be vertically scrollable');
		check(body.clientHeight > 120, 'mobile modal body must have usable viewport height');
		check(body.scrollHeight > body.clientHeight + 200, 'mobile modal body must overflow to reveal connection cards');
		body.scrollTop = body.scrollHeight;
		check(body.scrollTop > 100, 'mobile modal body must scroll down cleanly');
		const lastRect = rows[rows.length - 1].getBoundingClientRect();
		const bodyRect = body.getBoundingClientRect();
		check(lastRect.bottom <= bodyRect.bottom + 24 && lastRect.top >= bodyRect.top - 10, 'scrolling mobile body brings last connection card into view');
		check(getComputedStyle(tableWrap).overflowX === 'hidden', 'mobile card list keeps zero horizontal scroll');
	} else {
		check(tableWrap.clientHeight > 150, 'desktop table wrap keeps dedicated scroll viewport');
		check(tableWrap.scrollHeight > tableWrap.clientHeight + 100, 'desktop table wrap overflows for scrolling');
		tableWrap.scrollTop = 200;
		check(tableWrap.scrollTop > 0, 'desktop table wrap scrolls independently');
	}
	document.getElementById('result').textContent = JSON.stringify({ ok: true });
})().catch(error => { document.getElementById('result').textContent = JSON.stringify({ error: error.stack }); });
`;
}

async function runCase(t, mode, windowSize) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-cm-browser-'));
	const script = fixture(mode);
	const server = createServer((req, res) => {
		if (req.url === '/') {
			res.setHeader('Content-Type', 'text/html; charset=utf-8');
			res.end('<!doctype html><html' + (mode.includes('dark') ? ' data-darkmode="true"' : '') + '><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root" class="mf-dashboard"></div><pre id="result">pending</pre><script src="/fixture.js"></script>');
		} else if (req.url === '/fixture.js') {
			res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
			res.end(script);
		} else {
			res.writeHead(404); res.end();
		}
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.close(); server.closeAllConnections(); });
	const [width, height] = windowSize.split(',').map(Number);
	const runtime = await openBrowser({ browser, profile: directory, width, height, mobile: mode.includes('mobile'),
		url: `http://127.0.0.1:${server.address().port}/` });
	t.after(async () => {
		await runtime.close();
		await removeProfileDir(directory);
	});
	let result;
	const deadline = Date.now() + 10000;
	do {
		result = await runtime.evaluate('document.getElementById("result")?.textContent');
		if (result && result !== 'pending') break;
		await new Promise(resolve => setTimeout(resolve, 30));
	} while (Date.now() < deadline);
	assert.equal(await runtime.evaluate('innerWidth'), width, 'test must use the requested CSS viewport width');
	assert.equal(result, '{"ok":true}', result || 'Browser fixture timed out');
}

test('Connections monitor modal scrolls cleanly on mobile viewports without clipping footer',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		await runCase(t, 'mobile', '390,740');
	});

test('Connections monitor modal preserves independent table scrolling on desktop viewports',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		await runCase(t, 'desktop', '1280,860');
	});

for (const [mode, size] of [['graph-desktop', '1440,1000'], ['graph-laptop', '1280,766'], ['graph-mobile', '390,740'], ['graph-dark', '1280,860'], ['graph-short-mobile', '340,600']]) {
	test('Connections graph interactions, stable sampling and responsive layout: ' + mode,
		{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
			await runCase(t, mode, size);
		});
}

const themeBase = new URL('../packages/luci-theme-maofan/', import.meta.url);
const bootstrapCss = readFileSync(new URL('htdocs/luci-static/maofan/bootstrap.css', themeBase), 'utf8');
const cascadeBase = new URL('src/cascade/', themeBase);
const cascadeCss = readdirSync(cascadeBase).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL(name, cascadeBase), 'utf8')).join('\n');

test('Standalone connections graph page renders full-height graph without vertical clipping and supports inline drilldown',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		const directory = mkdtempSync(join(tmpdir(), 'maofan-cg-page-'));
		const script = `
const modules = ${JSON.stringify(modules)};
const cache = new Map();
function load(name) {
	if (cache.has(name)) return cache.get(name);
	const scope = { baseclass: { extend: value => value } };
	for (const match of modules[name].matchAll(/'require maofan\\.([\\w_]+) as (\\w+)';/g))
		scope[match[2]] = load(match[1]);
	const value = new Function(...Object.keys(scope), modules[name])(...Object.values(scope));
	cache.set(name, value); return value;
}
function check(value, message) { if (!value) throw Error(message); }
(async () => {
	const root = document.getElementById('root');
	const entries = Array.from({ length: 12 }, (_, i) => ({
		proto: 'tcp', state: 'ESTABLISHED', device_name: 'DESKTOP-G9GTEIR',
		src_ip: '192.168.31.10', src_port: 50000 + i, dst_ip: '198.18.0.' + (i + 4), dst_port: 443,
		service: 'HTTPS', timeout: 120, bytes: 8192 * (i + 1)
	}));
	const targets = Array.from({ length: 12 }, (_, i) => ({
		key: '198.18.0.' + (i + 4), label: '198.18.0.' + (i + 4), count: 6, device_count: 1,
		protocols: ['TCP:443 HTTPS'], bytes: 20000, rx_rate: (12 - i) * 500, tx_rate: 100,
		established: 4, connecting: 0, closing: 2
	}));
	const devices = Array.from({ length: 8 }, (_, i) => ({
		key: 'dev-' + i, ip: '192.168.31.' + (10 + i), name: '设备 ' + i, count: 40 - i,
		bytes: 50000, rx_rate: (8 - i) * 1000, tx_rate: 200, established: 30, connecting: 1, closing: 5
	}));
	const edges = targets.map((t, i) => ({
		source: 'dev-' + (i % 8), target: t.key, count: 6, bytes: 20000,
		rx_rate: t.rx_rate, tx_rate: t.tx_rate, established: 4, connecting: 0, closing: 2
	}));
	const requests = [];
	const api = {
		homeUrl: '/cgi-bin/luci/admin/dashboard',
		connections: async opts => {
			requests.push(opts);
			return {
				summary: { total: 838, max: 65536, tcp: 108, tcp_established: 47, tcp_closing: 61, udp: 1, udp_assured: 0, other: 0 },
				filtered_summary: { total: 109, tcp: 108, tcp_established: 47, tcp_closing: 61, udp: 1, udp_assured: 0, other: 0 },
				devices: devices.map(d => ({ mac: d.key, name: d.name, ip: d.ip, count: d.count, tcp: d.count, udp: 0 })),
				matched: 109,
				graph: { devices, targets, edges, ignored: 4, excluded: 10, device_count: 8, target_count: 12, accounting: true, sampled: true },
				entries
			};
		}
	};
	const cleanup = load('connections_graph_page').mount(root, api, { ip: 'dev-0', scope: 'all' });
	await new Promise(r => setTimeout(r, 80));
	check(requests[0].ip === 'dev-0' && requests[0].scope === 'all', 'initial URL filters reach API');
	const viewport = root.querySelector('.mf-cg-viewport');
	const scene = root.querySelector('.mf-cg-scene');
	check(viewport.clientHeight >= scene.clientHeight - 2, 'standalone page renders full graph height without vertical clipping: ' + viewport.clientHeight + ' vs ' + scene.clientHeight);
	check(root.querySelectorAll('.mf-cg-node.is-target').length === 12, 'renders all 12 targets');
	check(root.querySelector('.mf-cg-page-detail').hidden, 'detail table stays hidden until drilldown');
	root.querySelector('.mf-cg-node.is-target').click();
	await new Promise(r => setTimeout(r, 60));
	check(!root.querySelector('.mf-cg-page-detail').hidden, 'clicking target reveals inline detail table');
	check(root.querySelectorAll('.mf-cg-page-detail tbody tr').length === 12, 'detail table renders matching rows');
	Array.from(root.querySelectorAll('button')).find(b => b.textContent.trim() === '关闭明细').click();
	await new Promise(r => setTimeout(r, 60));
	check(root.querySelector('.mf-cg-page-detail').hidden, 'closing detail hides table and clears target');
	cleanup();
	let resolveFirst;
	const delayed = { connections: () => new Promise(resolve => { resolveFirst = resolve; }) };
	load('connections_graph_page').mount(root, delayed, {});
	root.remove();
	await new Promise(r => setTimeout(r, 20));
	check(!document.getElementById('maofan-dashboard-css'), 'unmount during first request releases the stylesheet');
	resolveFirst({ summary: {}, graph: { devices, targets, edges } });
	await new Promise(r => setTimeout(r, 20));
	check(!root.querySelector('.mf-cg-node'), 'late response cannot render into detached page');
	document.getElementById('result').textContent = JSON.stringify({ ok: true });
})().catch(error => { document.getElementById('result').textContent = JSON.stringify({ error: error.stack }); });
`;
		const server = createServer((req, res) => {
			if (req.url === '/') {
				res.setHeader('Content-Type', 'text/html; charset=utf-8');
				res.end('<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + bootstrapCss + '\n' + cascadeCss + '\n' + css + '</style><body><div id="maincontent"><div id="root"></div></div><pre id="result">pending</pre><script src="/fixture.js"></script></body>');
			} else if (req.url === '/fixture.js') {
				res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
				res.end(script);
			} else { res.writeHead(404); res.end(); }
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		t.after(() => { server.close(); server.closeAllConnections(); });
		const runtime = await openBrowser({ browser, profile: directory, width: 1280, height: 766,
			url: `http://127.0.0.1:${server.address().port}/` });
		t.after(async () => {
			await runtime.close();
			await removeProfileDir(directory);
		});
		let result;
		const deadline = Date.now() + 10000;
		do {
			result = await runtime.evaluate('document.getElementById("result")?.textContent');
			if (result && result !== 'pending') break;
			await new Promise(resolve => setTimeout(resolve, 30));
		} while (Date.now() < deadline);
		assert.equal(result, '{"ok":true}', result || 'Browser fixture timed out');
	});

test('Theme overlays (#modal_overlay, changelog dialog, mobile menu) scroll cleanly on mobile',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		const directory = mkdtempSync(join(tmpdir(), 'maofan-theme-scroll-'));
		const script = `
function check(value, message) { if (!value) throw Error(message); }
try {
	// 1. Native LuCI #modal_overlay with tall content + embedded wide table
	const overlay = document.getElementById('modal_overlay');
	const modal = overlay.querySelector('.modal');
	const wideTable = modal.querySelector('.table');
	check(getComputedStyle(overlay).overflowY === 'auto', '#modal_overlay must scroll vertically');
	check(getComputedStyle(overlay).overflowX === 'hidden', '#modal_overlay must prevent horizontal jitter');
	check(overlay.scrollHeight > overlay.clientHeight + 100, '#modal_overlay should overflow for tall modal');
	overlay.scrollTop = overlay.scrollHeight;
	check(overlay.scrollTop > 100, '#modal_overlay scrolls down cleanly');
	check(getComputedStyle(wideTable).overflowX === 'auto', 'embedded table inside #modal_overlay gets horizontal scroll fallback');
	check(wideTable.scrollWidth > wideTable.clientWidth, 'wide embedded table overflows inside its own scroller');
	check(modal.scrollWidth <= modal.clientWidth + 2, 'modal itself does not overflow horizontally');
	document.body.classList.remove('modal-overlay-active');
	overlay.style.display = 'none';

	// 2. Footer changelog dialog on short mobile screen
	const changelog = document.getElementById('mf-changelog');
	changelog.showModal();
	const clHead = changelog.querySelector('.mf-changelog-head');
	const clBody = changelog.querySelector('.mf-changelog-content');
	check(clHead.getBoundingClientRect().height >= 40, 'changelog header must not collapse');
	check(clBody.scrollHeight > clBody.clientHeight + 100, 'changelog content overflows for scrolling');
	clBody.scrollTop = clBody.scrollHeight;
	check(clBody.scrollTop > 100, 'changelog content scrolls down cleanly');
	changelog.close();

	// 3. Mobile navigation drawer dialog
	const menu = document.getElementById('mf-mobile-menu');
	document.documentElement.classList.add('mf-mobile-menu-open');
	menu.showModal();
	const menuHead = menu.querySelector('.mf-mobile-menu-head');
	const menuNav = menu.querySelector('#topmenu.nav');
	check(menuHead.getBoundingClientRect().height >= 44, 'mobile menu header must not collapse');
	check(menuNav.scrollHeight > menuNav.clientHeight + 100, 'mobile menu nav overflows for scrolling');
	menuNav.scrollTop = menuNav.scrollHeight;
	check(menuNav.scrollTop > 100, 'mobile menu nav scrolls down cleanly');
	menu.close();

	document.getElementById('result').textContent = JSON.stringify({ ok: true });
} catch (error) {
	document.getElementById('result').textContent = JSON.stringify({ error: error.stack });
}
`;
		const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${bootstrapCss}\n${cascadeCss}</style>
<body class="modal-overlay-active">
<div id="modal_overlay"><div class="modal">
	<h4>无线扫描</h4>
	<div class="table"><div class="tr">${Array.from({ length: 8 }, (_, i) => `<div class="td" style="min-width:120px">列 ${i}</div>`).join('')}</div></div>
	${Array.from({ length: 24 }, (_, i) => `<p>配置项 ${i + 1}</p>`).join('')}
	<div class="right"><button class="btn">关闭</button></div>
</div></div>
<dialog id="mf-changelog" class="mf-changelog">
	<div class="mf-changelog-head"><h2>更新日志</h2><button type="button">关闭</button></div>
	<div class="mf-changelog-content">${Array.from({ length: 30 }, (_, i) => `<p>变更说明条目 ${i + 1}</p>`).join('')}</div>
</dialog>
<header><dialog id="mf-mobile-menu">
	<div class="mf-mobile-menu-head"><strong>导航</strong><button id="mf-mobile-menu-close" type="button">关闭</button></div>
	<ul id="topmenu" class="nav">${Array.from({ length: 25 }, (_, i) => `<li><a href="#">菜单项 ${i + 1}</a></li>`).join('')}</ul>
</dialog></header>
<pre id="result">pending</pre>
<script src="/fixture.js"></script>
</body>`;
		const server = createServer((req, res) => {
			if (req.url === '/') {
				res.setHeader('Content-Type', 'text/html; charset=utf-8');
				res.end(html);
			} else if (req.url === '/fixture.js') {
				res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
				res.end(script);
			} else { res.writeHead(404); res.end(); }
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		t.after(() => { server.close(); server.closeAllConnections(); });
		const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
			'--disable-background-networking', '--window-size=420,520', '--virtual-time-budget=8000', '--dump-dom',
			`--user-data-dir=${directory}`, `http://127.0.0.1:${server.address().port}/`], { stdio: ['ignore', 'pipe', 'pipe'] });
		t.after(async () => {
			if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
			await removeProfileDir(directory);
		});
		let output = '', errors = '';
		child.stdout.setEncoding('utf8'); child.stdout.on('data', text => { output += text; });
		child.stderr.setEncoding('utf8'); child.stderr.on('data', text => { errors += text; });
		const [code] = await once(child, 'exit');
		assert.equal(code, 0, errors);
		const result = output.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];
		assert.equal(result, '{"ok":true}', result || output.slice(-2000));
	});
