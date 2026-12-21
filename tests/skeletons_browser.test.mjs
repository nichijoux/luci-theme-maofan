import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const themeBase = new URL('../packages/luci-theme-maofan/', import.meta.url);
const appBase = new URL('../packages/luci-app-maofan/', import.meta.url);
const bootstrapCss = readFileSync(new URL('htdocs/luci-static/maofan/bootstrap.css', themeBase), 'utf8');
const cascadeCss = readdirSync(new URL('src/cascade/', themeBase)).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL('src/cascade/' + name, themeBase), 'utf8')).join('\n')
	.replace(/@import[^;]+;/g, '');
const dashboardCss = readdirSync(new URL('src/dashboard/', appBase)).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL('src/dashboard/' + name, appBase), 'utf8')).join('\n');
const themeJs = '(function(){"use strict";\n' + readdirSync(new URL('src/theme/', themeBase)).filter(name => name.endsWith('.js')).sort()
	.map(name => readFileSync(new URL('src/theme/' + name, themeBase), 'utf8')).join('\n') + '\nmountTheme();\n})();';
const resources = new URL('htdocs/luci-static/resources/maofan/', appBase);
const appModules = Object.fromEntries(readdirSync(resources).filter(name => name.endsWith('.js'))
	.map(name => [name.slice(0, -3), readFileSync(new URL(name, resources), 'utf8')]));
const skeletonSource = readFileSync(new URL('src/theme/skeletons.js', themeBase), 'utf8');

const PAGE_CASES = [
	['admin-dashboard', 'dashboard', '.mf-skel-kpi'],
	['admin-status-connections_graph', 'connections-graph', '.mf-skel-cg-stage'],
	['admin-status-overview', 'status-overview', '.mf-skel-ring-card'],
	['admin-status-realtime-traffic', 'realtime', '.mf-skel-rt-stage'],
	['admin-status-syslog', 'logs', '.mf-skel-log-body'],
	['admin-status-routes', 'filter-table', '.mf-skel-filter-card'],
	['admin-system-opkg', 'packages', '.mf-skel-pkg-prog'],
	['admin-network-network', 'network-cards', '.mf-skel-net-row'],
	['admin-system-crontab', 'crontab', '.mf-skel-cron-row'],
	['admin-network-diagnostics', 'diagnostics', '.mf-skel-diag-grid'],
	['admin-network-firewall', 'table-list', '.mf-skel-tr'],
	['admin-status-logs-syslog', 'logs', '.mf-skel-log-body'],
	['admin-network-wireless', 'network-cards', '.mf-skel-radio-row'],
	['admin-system-flash', 'backup', '.mf-skel-dropzone'],
	['admin-system-filetransfer', 'file-transfer', '.mf-skel-transfer'],
	['admin-services-passwall-settings', 'service', '.mf-skel-service-grid'],
	['admin-network-turboacc', 'service', '.mf-skel-service-status'],
	['admin-system-ttyd', 'embedded', '.mf-skel-embedded'],
	['admin-system-system', 'form-settings', '.mf-skel-form-row'],
	['admin-services-customapp', 'form-settings', '.mf-skel-form-row']
];

test('skeleton layout resolver maps every LuCI/MaoFan page and pathname fallback', () => {
	const mockWindow = { location: { pathname: '' } };
	const mockDoc = {
		body: { getAttribute: () => '' },
		getElementById: () => null,
		querySelector: () => null
	};
	new Function('window', 'document', skeletonSource + '\nmountThemeSkeletons(null);')(mockWindow, mockDoc);
	assert.equal(typeof mockWindow.mfSkeleton.resolveLayout, 'function');

	for (const [page, expected] of PAGE_CASES)
		assert.equal(mockWindow.mfSkeleton.resolveLayout(page, ''), expected, page);

	// Pathname fallback when data-page is empty
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/dashboard'), 'dashboard');
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/status/dmesg'), 'logs');
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/status/processes/'), 'filter-table');
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/network/wireless'), 'network-cards');
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/system/package-manager'), 'packages');
	assert.equal(mockWindow.mfSkeleton.resolveLayout('', '/cgi-bin/luci/admin/status/connections_graph'), 'connections-graph');

	// Legacy floating spinner card rule must be gone
	assert.doesNotMatch(cascadeCss, /#view:has\(> div\.spinning:only-child\)/);
});

const browserOpts = { skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 60000 };

async function waitForSkeletons(session) {
	for (let i = 0; i < 100; i++) {
		if (await session.evaluate('!!window.mfSkeleton && document.readyState === "complete"').catch(() => false))
			return;
		await new Promise(resolve => setTimeout(resolve, 30));
	}
	assert.fail('Skeleton fixture did not load');
}

test('page-adapted view skeletons replace #view spinner cleanly across layouts, themes and viewports', browserOpts, async t => {
	const server = createServer((req, res) => {
		const url = new URL(req.url, 'http://127.0.0.1');
		const page = url.searchParams.get('page') || 'admin-system-system';
		const dark = url.searchParams.get('dark') === '1';
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(`<!doctype html>
<html lang="zh-cn" data-darkmode="${dark ? 'true' : 'false'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>${bootstrapCss}\n${cascadeCss}</style>
</head>
<body data-page="${page}">
<header><ul id="topmenu"><li><a href="/cgi-bin/luci/admin/dashboard">主页</a></li></ul></header>
<main id="maincontent" class="container">
	<div id="view"><div class="spinning">正在加载视图…</div></div>
</main>
<footer><span>LuCI</span></footer>
<script>${themeJs.replace(/<\/script>/gi, '<\\/script>')}</script>
</body>
</html>`);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.close(); server.closeAllConnections(); });
	const baseUrl = `http://127.0.0.1:${server.address().port}/`;

	const profile = mkdtempSync(join(tmpdir(), 'maofan-skel-pages-'));
	const sessions = [];
	t.after(async () => {
		await Promise.all(sessions.map(session => session.close()));
		await removeProfileDir(profile);
	});

	const desktopSession = await openBrowser({ browser, profile: join(profile, 'd'), width: 1280, height: 900, url: `${baseUrl}?page=admin-dashboard&dark=0` });
	sessions.push(desktopSession);
	await waitForSkeletons(desktopSession);

	for (const [page, layout, marker] of PAGE_CASES) {
		const desktop = await desktopSession.evaluate(`(() => {
			if (document.body.getAttribute('data-page') !== ${JSON.stringify(page)}) {
				document.body.setAttribute('data-page', ${JSON.stringify(page)});
				document.documentElement.setAttribute('data-darkmode', 'false');
				const view = document.getElementById('view');
				view.innerHTML = '<div class="spinning">正在加载视图…</div>';
				window.mfSkeleton.upgrade(view);
			}
			const el = document.querySelector('#view > .mf-view-skeleton');
			const before = el ? getComputedStyle(el, '::before').content : '';
			const markerEl = el ? el.querySelector(${JSON.stringify(marker)}) : null;
			const bar = el ? el.querySelector('.mf-skel-bar') : null;
			const sr = el ? el.querySelector('.mf-sr-only') : null;
			return {
				page: document.body.getAttribute('data-page'),
				layout: el && el.getAttribute('data-mf-skel'),
				busy: el && el.getAttribute('aria-busy'),
				srText: sr && sr.textContent,
				beforeNone: before === 'none' || before === '',
				hasMarker: !!markerEl,
				barW: bar ? bar.getBoundingClientRect().width : 0,
				barH: bar ? bar.getBoundingClientRect().height : 0,
				height: el.querySelector('.mf-page-skel').clientHeight,
				available: document.querySelector('footer').getBoundingClientRect().top - 48,
				overflow: document.documentElement.scrollWidth > window.innerWidth
			};
		})()`);
		assert.equal(desktop.page, page, `${page}: page set`);
		assert.equal(desktop.layout, layout, `${page}: desktop layout`);
		assert.equal(desktop.busy, 'true', `${page}: aria-busy`);
		assert.equal(desktop.srText, '正在加载视图…', `${page}: preserves sr-only text`);
		assert.equal(desktop.beforeNone, true, `${page}: spinner ::before suppressed`);
		assert.equal(desktop.hasMarker, true, `${page}: renders ${marker}`);
		assert.ok(desktop.barW > 0 && desktop.barH > 0, `${page}: shimmer bars visible`);
		assert.equal(desktop.overflow, false, `${page}: desktop fits viewport`);
		assert.ok(desktop.height > 600 && Math.abs(desktop.height - desktop.available) < 2, `${page}: fills the desktop content area`);
	}

	// LuCI 21.02 replaces the template loader when constructing a view. Check
	// the handoff before the next paint and then resolve to a long, scrollable page.
	const swap = await desktopSession.evaluate(`(async () => {
		const view = document.getElementById('view');
		const shell = document.getElementById('maincontent');
		const width = shell.offsetWidth;
		const loading = view.firstElementChild.dataset.mfSkel;
		view.innerHTML = '<div class="spinning">正在加载视图…</div>';
		await Promise.resolve();
		const same = !!loading && view.firstElementChild.dataset.mfSkel === loading;
		view.innerHTML = '<article style="height:1800px">内容</article>';
		await new Promise(requestAnimationFrame);
		const style = getComputedStyle(view);
		return [same, shell.offsetWidth === width, style.opacity, style.transform,
			document.querySelectorAll('.mf-view-skeleton, .mf-route-preview').length];
	})()`);
	assert.deepEqual(swap, [true, true, '1', 'none', 0], 'loaders hand off without a spinner, shift or second entrance');

	// Verify mobile (375px and 320px) + dark mode overflow & geometry across representative layouts
	for (const width of [375, 320]) {
		const mobileSession = await openBrowser({ browser, profile: join(profile, 'm' + width), width, height: 812, mobile: true, url: `${baseUrl}?page=admin-dashboard&dark=1` });
		sessions.push(mobileSession);
		await waitForSkeletons(mobileSession);
		for (const [page, layout] of PAGE_CASES) {
			const mobile = await mobileSession.evaluate(`(() => {
				document.body.setAttribute('data-page', ${JSON.stringify(page)});
				document.documentElement.setAttribute('data-darkmode', 'true');
				const view = document.getElementById('view');
				view.innerHTML = '<div class="spinning">正在加载视图…</div>';
				window.mfSkeleton.upgrade(view);
				const el = document.querySelector('#view > .mf-view-skeleton');
				return {
					page: document.body.getAttribute('data-page'),
					layout: el && el.getAttribute('data-mf-skel'),
					columnWidth: el.querySelector('.mf-skel-cg-node, .mf-skel-log-line')?.offsetWidth,
					height: el.querySelector('.mf-page-skel').clientHeight,
					available: document.querySelector('footer').getBoundingClientRect().top - el.getBoundingClientRect().top - 16,
					overflow: document.documentElement.scrollWidth > window.innerWidth
				};
			})()`);
			assert.equal(mobile.page, page, `${page}/${width}: page set`);
			assert.equal(mobile.layout, layout, `${page}/${width}: mobile dark layout`);
			if (layout === 'connections-graph' || layout === 'logs')
				assert.ok(mobile.columnWidth > 60, `${page}/${width}: graph nodes and log lines have usable width`);
			assert.equal(mobile.overflow, false, `${page}/${width}: no horizontal overflow`);
			assert.ok(mobile.height > 500 && Math.abs(mobile.height - mobile.available) < 2, `${page}/${width}: fills the mobile content area`);
		}
	}
});

test('section loaders become tailored skeletons while buttons, alerts and modals keep compact spinners', browserOpts, async t => {
	const html = `<!doctype html>
<html lang="zh-cn" data-darkmode="false">
<head><meta charset="utf-8"><style>${bootstrapCss}\n${cascadeCss}</style></head>
<body data-page="admin-status-overview">
<main id="maincontent" class="container">
	<div id="view">
		<div class="cbi-section"><h3>系统</h3><div id="sec-sys" class="spinning">正在收集数据…</div></div>
		<div class="cbi-section"><h3>内存</h3><div id="sec-mem" class="spinning">正在收集数据…</div></div>
		<div class="cbi-section"><h3>网络</h3><div id="sec-net" class="spinning">正在收集数据…</div></div>
		<div class="cbi-section"><h3>已分配的 DHCP 租约</h3><p id="sec-lease" class="spinning">正在收集数据…</p></div>
		<div class="cbi-section">
			<button id="spin-btn" class="btn spinning">保存中…</button>
			<div id="spin-alert" class="alert-message spinning">正在应用配置…</div>
		</div>
	</div>
</main>
<div id="modal_overlay"><div class="modal"><div id="modal-spin" class="spinning">正在重启…</div></div></div>
<script>${themeJs.replace(/<\/script>/gi, '<\\/script>')}</script>
</body>
</html>`;
	const server = createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(html);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.close(); server.closeAllConnections(); });

	const profile = mkdtempSync(join(tmpdir(), 'maofan-skel-sections-'));
	const session = await openBrowser({ browser, profile, width: 1280, height: 900, url: `http://127.0.0.1:${server.address().port}/` });
	t.after(async () => {
		await session.close();
		await removeProfileDir(profile);
	});

	await waitForSkeletons(session);
	const state = await session.evaluate(`(() => ({
		sys: document.getElementById('sec-sys').getAttribute('data-mf-sec-skel'),
		mem: document.getElementById('sec-mem').getAttribute('data-mf-sec-skel'),
		net: document.getElementById('sec-net').getAttribute('data-mf-sec-skel'),
		lease: document.getElementById('sec-lease').getAttribute('data-mf-sec-skel'),
		memRings: document.querySelectorAll('#sec-mem .mf-skel-ring-card').length,
		btnUpgraded: document.getElementById('spin-btn').hasAttribute('data-mf-sec-skel'),
		alertUpgraded: document.getElementById('spin-alert').hasAttribute('data-mf-sec-skel'),
		modalUpgraded: document.getElementById('modal-spin').hasAttribute('data-mf-sec-skel'),
		btnBefore: getComputedStyle(document.getElementById('spin-btn'), '::before').content
	}))()`);
	assert.equal(state.sys, 'kv');
	assert.equal(state.mem, 'rings');
	assert.equal(state.net, 'cards');
	assert.equal(state.lease, 'table');
	assert.ok(state.memRings >= 3);
	assert.equal(state.btnUpgraded, false);
	assert.equal(state.alertUpgraded, false);
	assert.equal(state.modalUpgraded, false);
	assert.notEqual(state.btnBefore, 'none');

	const reused = await session.evaluate(`(async () => {
		const section = document.getElementById('sec-mem');
		section.classList.remove('spinning');
		section.textContent = '128 MB';
		await new Promise(requestAnimationFrame);
		return [section.textContent, section.classList.contains('mf-sec-skeleton'),
			section.getAttribute('aria-busy'), section.getAttribute('role'), section.getAttribute('data-mf-sec-skel')];
	})()`);
	assert.deepEqual(reused, ['128 MB', false, null, null, null]);

	const recycledView = await session.evaluate(`(async () => {
		const view = document.getElementById('view');
		view.innerHTML = '<div class="spinning" role="region" aria-busy="false">读取中</div>';
		await new Promise(resolve => document.addEventListener('mf:luci-mutations', resolve, { once: true }));
		const loader = view.firstElementChild;
		const upgraded = loader.dataset.mfSkel;
		loader.hidden = true;
		const hidden = !loader.getClientRects().length;
		loader.hidden = false;
		loader.classList.remove('spinning');
		loader.append('已完成');
		await new Promise(requestAnimationFrame);
		return [upgraded, hidden, loader.textContent, loader.getAttribute('role'), loader.getAttribute('aria-busy')];
	})()`);
	assert.deepEqual(recycledView, ['status-overview', true, '已完成', 'region', 'false']);

	const controls = await session.evaluate(`(() => {
		const view = document.getElementById('view');
		return [
			'<button class="btn spinning">保存中</button>',
			'<div class="alert-message spinning">正在应用</div>',
			'<div class="spinning"><input value="原始内容"></div>',
			'<p class="spinning">正在检查</p><div>正文</div>'
		].map(html => {
			view.innerHTML = html;
			window.mfSkeleton.upgrade(view);
			const el = view.firstElementChild;
			return !el.hasAttribute('data-mf-skel') && getComputedStyle(el).fontSize !== '0px' &&
				getComputedStyle(el, '::before').content !== 'none';
		});
	})()`);
	assert.deepEqual(controls, [true, true, true, true]);
});

test('app views (connections graph page, connections modal, network features) show skeletons during initial load and swap cleanly', browserOpts, async t => {
	const html = `<!doctype html>
<html lang="zh-cn" data-darkmode="false">
<head><meta charset="utf-8"><style>${bootstrapCss}\n${cascadeCss}\n${dashboardCss}</style></head>
<body data-page="admin-status-connections_graph">
<main id="maincontent" class="container">
	<div id="view"><div class="spinning">正在加载视图…</div></div>
	<div id="modal-host" class="mf-dashboard"></div>
	<div id="feat-host" class="mf-dashboard"></div>
</main>
<script>${themeJs.replace(/<\/script>/gi, '<\\/script>')}</script>
<script>
const modules = ${JSON.stringify(appModules).replace(/</g, '\\u003c')};
const cache = new Map();
window.L = { resource: () => '/resources' };
window.loadMf = function(name) {
	if (cache.has(name)) return cache.get(name);
	const scope = { baseclass: { extend: value => value } };
	for (const match of modules[name].matchAll(/'require maofan\\.([\\w_]+) as (\\w+)';/g)) scope[match[2]] = loadMf(match[1]);
	const value = new Function(...Object.keys(scope), modules[name])(...Object.values(scope));
	cache.set(name, value);
	return value;
};
window.resolvers = {};
const sampleConn = {
	summary: { total: 42, max: 65536, tcp: 30, tcp_established: 22, tcp_closing: 8, udp: 12, udp_assured: 10, other: 0 },
	filtered_summary: { total: 42, tcp: 30, tcp_established: 22, tcp_closing: 8, udp: 12, udp_assured: 10, other: 0 },
	matched: 42,
	devices: [{ mac: 'aa:bb:cc:00:00:01', name: 'MacBook', ip: '192.168.1.10', count: 42, tcp: 30, udp: 12 }],
	entries: [{ proto: 'tcp', src_ip: '192.168.1.10', src_port: 51000, dst_ip: '1.1.1.1', dst_port: 443, service: 'HTTPS', device_name: 'MacBook', state: 'ESTABLISHED', timeout: 300, bytes: 8192 }],
	graph: {
		devices: [{ key: 'aa:bb:cc:00:00:01', name: 'MacBook', ip: '192.168.1.10', count: 42, rx_rate: 1000, tx_rate: 500, established: 22, connecting: 0, closing: 8 }],
		targets: [{ key: '1.1.1.1', label: '1.1.1.1', count: 42, device_count: 1, protocols: ['TCP:443 HTTPS'], rx_rate: 1000, tx_rate: 500, established: 22, connecting: 0, closing: 8 }],
		edges: [{ source: 'aa:bb:cc:00:00:01', target: '1.1.1.1', count: 42, rx_rate: 1000, tx_rate: 500, established: 22, connecting: 0, closing: 8 }],
		accounting: true, sampled: true
	}
};
window.mountAppTargets = function() {
	const view = document.getElementById('view');
	const cgRoot = document.createElement('div');
	cgRoot.id = 'maofan-connections-graph-root';
	loadMf('connections_graph_page').mount(cgRoot, {
		homeUrl: '/cgi-bin/luci/admin/dashboard',
		connections: () => new Promise(resolve => { window.resolvers.cg = (data = sampleConn) => resolve(structuredClone(data)); })
	}, {});
	const wrapper = document.createElement('div');
	wrapper.appendChild(cgRoot);
	view.replaceChildren(wrapper);

	const icons = loadMf('icons'), format = loadMf('format'), controls = loadMf('dashboard_controls').create();
	const modal = loadMf('connections').createConnectionsModal(document.getElementById('modal-host'), {
		connections: () => new Promise((resolve, reject) => {
			window.resolvers.modal = () => resolve(structuredClone(sampleConn));
			window.resolvers.failModal = () => reject(Error('offline'));
		})
	}, { ...controls, icon: icons.icon, guessIcon: format.guessDeviceIcon });
	window.testModal = modal;
	modal.open('');

	const feat = loadMf('network_features').create({
		networkGet: () => new Promise(resolve => { window.resolvers.feat = () => resolve({ ok: true, choices: ['off', 'sw', 'hw'], value: 'hw' }); })
	}, () => {});
	document.getElementById('feat-host').appendChild(feat.el);
	feat.el.querySelector('.mf-feat-tile').click();
};
</script>
</body>
</html>`;
	const server = createServer((req, res) => {
		res.setHeader('Content-Type', 'text/html; charset=utf-8');
		res.end(html);
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.close(); server.closeAllConnections(); });

	const profile = mkdtempSync(join(tmpdir(), 'maofan-skel-app-'));
	const session = await openBrowser({ browser, profile, width: 1280, height: 900, url: `http://127.0.0.1:${server.address().port}/` });
	t.after(async () => {
		await session.close();
		await removeProfileDir(profile);
	});

	// Before mount, #view already displays the connections-graph skeleton
	await waitForSkeletons(session);
	assert.equal(await session.evaluate(`document.querySelector('#view > .mf-view-skeleton')?.getAttribute('data-mf-skel')`), 'connections-graph');

	// Mount all 3 async widgets while RPCs remain pending
	await session.evaluate(`window.mountAppTargets()`);
	await session.evaluate(`new Promise(r => setTimeout(r, 60))`);
	const pending = await session.evaluate(`(() => ({
		cgPendingAttr: document.getElementById('maofan-connections-graph-root').getAttribute('data-mf-skel-pending'),
		cgSkelVisible: !document.querySelector('#maofan-connections-graph-root .mf-cg-skel-stage').hidden,
		cgChipSkels: document.querySelectorAll('#maofan-connections-graph-root .mf-cm-chip-skel').length,
		viewEnteredEarly: document.getElementById('view').classList.contains('mf-view-enter'),
		modalLoading: document.querySelector('#modal-host .mf-connections-modal').classList.contains('is-initial-loading'),
		modalGraphSkelVisible: !document.querySelector('#modal-host .mf-cg-skel-stage').hidden,
		modalTableSkelRows: document.querySelectorAll('#modal-host .mf-cm-skel-row').length,
		featSkelVisible: !document.querySelector('#feat-host .mf-feat-skel').hidden
	}))()`);
	assert.equal(pending.cgPendingAttr, '1');
	assert.equal(pending.cgSkelVisible, true);
	assert.equal(pending.cgChipSkels, 5);
	assert.equal(pending.viewEnteredEarly, false, 'view reveal waits until skeleton finishes');
	assert.equal(pending.modalLoading, true);
	assert.equal(pending.modalGraphSkelVisible, true);
	assert.equal(pending.modalTableSkelRows, 5);
	assert.equal(pending.featSkelVisible, true);

	const failed = await session.evaluate(`(async () => {
		resolvers.cg({});
		resolvers.failModal();
		await new Promise(requestAnimationFrame);
		return [
			document.querySelectorAll('.mf-cm-chip-skel, .mf-cm-skel-row, [data-mf-skel-pending], .is-initial-loading').length,
			document.querySelector('.mf-cg-page-footer').textContent,
			document.querySelector('.mf-cm-footer').textContent
		];
	})()`);
	assert.deepEqual(failed, [0, '连接数据暂不可用', '读取连接失败：offline']);

	// Retry both views after the initial failure.
	await session.evaluate(`for (const selector of ['.mf-cg-page-actions', '.mf-modal-actions']) {
		Array.from(document.querySelector(selector).querySelectorAll('button')).find(b => b.textContent === '刷新').click();
	}`);
	await session.evaluate(`window.resolvers.cg(); window.resolvers.modal(); window.resolvers.feat();`);
	await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
	const settled = await session.evaluate(`(() => ({
		cgPendingAttr: document.getElementById('maofan-connections-graph-root').getAttribute('data-mf-skel-pending'),
		cgSkelHidden: document.querySelector('#maofan-connections-graph-root .mf-cg-skel-stage').hidden,
		cgNodes: document.querySelectorAll('#maofan-connections-graph-root .mf-cg-node').length,
		modalLoading: document.querySelector('#modal-host .mf-connections-modal').classList.contains('is-initial-loading'),
		modalGraphSkelHidden: document.querySelector('#modal-host .mf-cg-skel-stage').hidden,
		modalNodes: document.querySelectorAll('#modal-host .mf-cg-node').length,
		featSkelHidden: document.querySelector('#feat-host .mf-feat-skel').hidden,
		featSelectHidden: document.querySelector('#feat-host select').hidden
	}))()`);
	assert.equal(settled.cgPendingAttr, null);
	assert.equal(settled.cgSkelHidden, true);
	assert.ok(settled.cgNodes >= 2);
	assert.equal(settled.modalLoading, false);
	assert.equal(settled.modalGraphSkelHidden, true);
	assert.ok(settled.modalNodes >= 2);
	assert.equal(settled.featSkelHidden, true);
	assert.equal(settled.featSelectHidden, false);

	const reopened = await session.evaluate(`(async () => {
		const modal = document.querySelector('.mf-connections-modal');
		testModal.close();
		testModal.open('192.168.1.99');
		const pendingNote = modal.querySelector('.mf-cm-footer').textContent;
		resolvers.failModal();
		await new Promise(requestAnimationFrame);
		return [pendingNote, modal.querySelector('.mf-pill-muted').textContent,
			modal.querySelector('.mf-cm-val').textContent,
			modal.querySelectorAll('.mf-cm-chip-skel, .mf-cm-skel-row').length,
			Array.from(modal.querySelectorAll('.mf-cg-node')).some(el => el.getClientRects().length > 0)];
	})()`);
	assert.deepEqual(reopened, ['正在读取实时连接…', '共 — 条', '—', 0, false]);
});
