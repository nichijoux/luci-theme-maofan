import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openBrowser, removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const appBase = new URL('../packages/luci-app-maofan/', import.meta.url);
const themeBase = new URL('../packages/luci-theme-maofan/', import.meta.url);
const resources = new URL('htdocs/luci-static/resources/maofan/', appBase);
const modules = Object.fromEntries(readdirSync(resources).filter(name => name.endsWith('.js'))
	.map(name => [name.slice(0, -3), readFileSync(new URL(name, resources), 'utf8')]));
const dashboardCss = readdirSync(new URL('src/dashboard/', appBase)).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL('src/dashboard/' + name, appBase), 'utf8')).join('\n');
const themeCss = readdirSync(new URL('src/cascade/', themeBase)).filter(name => name.endsWith('.css') && name !== '01-shell.css').sort()
	.map(name => readFileSync(new URL('src/cascade/' + name, themeBase), 'utf8')).join('\n');
const shellCss = readFileSync(new URL('src/cascade/01-shell.css', themeBase), 'utf8').replace('@import url("bootstrap.css");', '');
const themeJs = '(function(){"use strict";\n' + readdirSync(new URL('src/theme/', themeBase)).filter(name => name.endsWith('.js')).sort()
	.map(name => readFileSync(new URL('src/theme/' + name, themeBase), 'utf8')).join('\n') + '\nmountTheme();\n})();';
const appearanceJs = readFileSync(new URL('htdocs/luci-static/maofan/appearance.js', themeBase), 'utf8');
const themeModeHtml = readFileSync(new URL('luasrc/view/themes/maofan/theme_mode.htm', themeBase), 'utf8');

function buildFixtureHtml() {
	return `<!doctype html>
<html lang="zh-cn" data-darkmode="false">
<head>
<meta charset="utf-8">
<script>${appearanceJs.replace(/<\/script>/gi, '<\\/script>')}</script>
<style>${shellCss}\n${themeCss}\n${dashboardCss}</style>
</head>
<body data-page="admin-dashboard">
<header>
	<a class="brand mf-brand-wordmark" href="/cgi-bin/luci/admin/dashboard"><span class="mf-brand-wrap"><span class="mf-brand-name">MaoFan</span></span></a>
	<ul class="nav" id="topmenu">
		<li class="mf-current"><a href="/cgi-bin/luci/admin/dashboard">主页</a></li>
		<li class="dropdown mf-branch"><a class="menu" href="#">网络</a>
			<ul class="dropdown-menu">
				<li><a href="/cgi-bin/luci/admin/network/network">接口</a></li>
				<li><a href="/cgi-bin/luci/admin/network/wireless">无线</a></li>
				<li><a href="/cgi-bin/luci/admin/network/dhcp">DHCP/DNS</a></li>
				<li><a href="/cgi-bin/luci/admin/network/firewall">防火墙</a></li>
			</ul>
		</li>
		<li class="dropdown mf-branch"><a class="menu" href="#">系统</a>
			<ul class="dropdown-menu">
				<li><a href="/cgi-bin/luci/admin/system/admin">管理权</a></li>
				<li><a href="/cgi-bin/luci/admin/system/crontab">计划任务</a></li>
			</ul>
		</li>
	</ul>
	<div class="mf-sidebar-foot">
		${themeModeHtml}
		<div class="mf-foot-actions">
			<button type="button" id="mf-cmd-trigger" class="mf-foot-icon-btn">K</button>
			<button type="button" id="mf-settings-trigger" class="mf-foot-icon-btn">S</button>
			<button type="button" id="mf-sidebar-toggle" class="mf-collapse-btn">C</button>
		</div>
	</div>
</header>
<div id="maincontent" class="container"><div id="mount"></div></div>
<script>${themeJs.replace(/<\/script>/gi, '<\\/script>')}</script>
<script>
const modules = ${JSON.stringify(modules).replace(/</g, '\\u003c')};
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
window.calls = { deviceSave: [], staticIpSave: [], networkSave: [], rebootNow: 0, failFirstSnapshot: true, failNextDeviceSave: false };
window.mockState = {
	binding: { bound: true, ip: '192.168.1.101', name: 'MacBook Pro', gateway_mode: 'inherit', dns_mode: 'ali', dns: '' },
	snapshot: {
		time: 1000, uptime: 86400,
		board: { model: 'MaoFan Router AX6000' },
		wan: { up: true, device: 'pppoe-wan', proto: 'pppoe', ip: '100.64.10.2', gateway: '100.64.0.1', gateway_latency_ms: 4, dns: ['223.5.5.5', '119.29.29.29'] },
		nat: { type: 'full-cone', public_ip: '203.0.113.88', time: 980 },
		connections: { count: 120, max: 65536 },
		counters: { rx: 1000000, tx: 300000 },
		latest_rate: { rx: 2400000, tx: 450000, time: 1000 },
		cpu_percent: 18, cpu_cores: 4, cpu_freq_mhz: 2000,
		memory: { total: 1073741824, available: 629145600 },
		storage: { btotal: 1000, bavail: 720, frsize: 65536 },
		temperatures: { cpu: 46.5, wifi: 50.2 },
		features: { offload: { enabled: true, mode: 'hw' }, congestion: { enabled: true, algo: 'bbr' }, fullcone: { enabled: true } },
		radios: [
			{ ssid: 'MaoFan_5G', band: '5 GHz', channel: 36, htmode: 'EHT160', encryption: 'WPA3', clients: 1 },
			{ ssid: 'MaoFan_2.4G', band: '2.4 GHz', channel: 6, htmode: 'HE40', encryption: 'WPA2', clients: 1 }
		],
		ports: [
			{ name: 'eth0', label: 'WAN', role: 'wan', up: true, speed: 2500, duplex: 'full' },
			{ name: 'lan1', label: 'LAN1', role: 'lan', up: true, speed: 1000, duplex: 'full' }
		],
		clients: [
			{ mac: 'aa:bb:cc:dd:ee:01', name: 'MacBook Pro', hostname: 'MacBook-Pro', custom_name: '', ip: '192.168.1.101', state: 'REACHABLE', access: 'Wi-Fi · 5 GHz', wireless: { band: '5 GHz', wifi_gen: 'Wi-Fi 7', signal: -52, noise: -90, mhz: 160, nss: 2, rx_rate: 2882, tx_rate: 2402, connected_time: 7200 }, conns: 24, dhcp_static: true },
			{ mac: 'aa:bb:cc:dd:ee:02', name: 'Smart Lamp', hostname: 'lamp', custom_name: '', ip: '192.168.1.102', state: 'REACHABLE', access: 'Wi-Fi · 2.4 GHz', wireless: { band: '2.4 GHz', wifi_gen: 'Wi-Fi 6', signal: -61 }, conns: 3, dhcp_static: false }
		],
		offline_clients: [
			{ mac: 'aa:bb:cc:dd:ee:09', name: 'Old iPad', hostname: 'old-ipad', ip: '192.168.1.199', online: false, state: 'OFFLINE', last_seen: 800, access: 'Wi-Fi · 5 GHz' }
		],
		accounting: {
			available: true, period: '本月',
			totals: { 'aa:bb:cc:dd:ee:01': { rx: 500000000, tx: 100000000 }, 'aa:bb:cc:dd:ee:02': { rx: 12000000, tx: 4000000 } },
			today: { 'aa:bb:cc:dd:ee:01': { rx: 50000000, tx: 10000000 }, 'aa:bb:cc:dd:ee:02': { rx: 1200000, tx: 400000 } },
			daily: { dates: ['12-03','12-04','12-05','12-06','12-07','12-08','12-09'], by_mac: { 'aa:bb:cc:dd:ee:09': [[1000,500],[2000,800],[3000,1200],[0,0],[4000,1500],[1200,400],[0,0]] } },
			rates: { 'aa:bb:cc:dd:ee:01': { rx: 1200000, tx: 200000, h: [[1000,200],[1200,300]] }, 'aa:bb:cc:dd:ee:02': { rx: 1000, tx: 200, h: [[10,2],[12,3]] } }
		},
		settings: { wan: 'auto', nav_layout: 'side', temp_layout: 'grid', brand_title: 'MaoFan', wallpaper_mode: 'bing', update_check: false, oui_icons: false, interfaces: [{ name: 'wan', proto: 'pppoe', up: true }] }
	}
};
window.api = {
	snapshot: async () => {
		if (window.calls.failFirstSnapshot) {
			window.calls.failFirstSnapshot = false;
			throw new Error('模拟接口超时');
		}
		return structuredClone(window.mockState.snapshot);
	},
	connections: async (opts) => ({
		summary: { total: 1, max: 65536, tcp: 1, tcp_established: 1, tcp_closing: 0, udp: 0, udp_assured: 0, other: 0 },
		matched: opts.q === 'nomatch' ? 0 : 1,
		devices: [{ name: 'MacBook Pro', ip: '192.168.1.101', mac: 'aa:bb:cc:dd:ee:01', count: 1, tcp: 1, udp: 0 }],
		entries: opts.q === 'nomatch' ? [] : [{ proto: 'tcp', src_ip: '192.168.1.101', src_port: 51234, dst_ip: '1.1.1.1', dst_port: 443, service: 'HTTPS', device_name: 'MacBook Pro', state: 'ESTABLISHED', timeout: 7400, bytes: 204800 }],
		graph: { devices: [{ key: 'aa:bb:cc:dd:ee:01', name: 'MacBook Pro', ip: '192.168.1.101', count: 1 }], targets: [], edges: [] }
	}),
	deviceSave: async (mac, name, icon) => {
		window.calls.deviceSave.push({ mac, name, icon });
		if (window.calls.failNextDeviceSave) {
			window.calls.failNextDeviceSave = false;
			return { ok: false, error: '写入被拒绝' };
		}
		const target = window.mockState.snapshot.clients.find(c => c.mac === mac);
		if (target) { target.custom_name = name; target.name = name || 'MacBook Pro'; target.icon = icon === 'auto' ? '' : icon; }
		return { ok: true };
	},
	staticIpGet: async () => ({ ok: true, mode: 'device-gateway', lan_ip: '192.168.1.1', binding: structuredClone(window.mockState.binding), presets: [{ id: 'p1', label: '旁路由', address: '192.168.1.2' }] }),
	staticIpSave: async (payload) => {
		window.calls.staticIpSave.push(payload);
		if (payload.action === 'delete') window.mockState.binding = { bound: false };
		else window.mockState.binding = { bound: true, ip: payload.ip, name: payload.name, gateway_mode: payload.gateway_mode, dns_mode: payload.dns_mode, dns: payload.dns };
		return { ok: true };
	},
	networkGet: async () => ({ ok: true, value: 'hw', choices: ['off', 'sw', 'hw'] }),
	networkSave: async (key, value, previous) => {
		window.calls.networkSave.push({ key, value, previous });
		window.mockState.snapshot.features.offload = { enabled: value !== 'off', mode: value };
		return { ok: true, features: structuredClone(window.mockState.snapshot.features) };
	},
	settingsSave: async (opts) => ({ ok: true, settings: opts }),
	nat: async () => ({ ok: true }),
	rebootNow: async () => { window.calls.rebootNow++; return true; },
	urls: { network: '/cgi-bin/luci/admin/network/network', wireless: '/cgi-bin/luci/admin/network/wireless', connectionsGraph: '/cgi-bin/luci/admin/status/connections_graph' }
};
window.stopDashboard = loadMf('dashboard').mount(document.getElementById('mount'), window.api);
</script>
</body>
</html>`;
}

test('UX principles browser suite: skeleton/error recovery, command palette, intent filters, optimistic updates, undo & spatial return',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 60000 }, async t => {
		const html = buildFixtureHtml();
		const server = createServer((req, res) => {
			res.setHeader('Content-Type', 'text/html; charset=utf-8');
			res.end(html);
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		t.after(() => { server.close(); server.closeAllConnections(); });

		const profile = mkdtempSync(join(tmpdir(), 'maofan-ux-browser-'));
		const session = await openBrowser({
			browser,
			profile,
			width: 1366,
			height: 920,
			url: `http://127.0.0.1:${server.address().port}/`
		});
		t.after(async () => {
			await session.close();
			await removeProfileDir(profile);
		});

		// 1. Initial load fails -> polished error recovery card with retry button
		await session.evaluate(`new Promise(r => setTimeout(r, 120))`);
		const initErr = await session.evaluate(`(() => {
			const card = document.querySelector('.mf-init-error');
			const retry = card && card.querySelector('.mf-primary');
			return { hasCard: !!card, retryText: retry && retry.textContent };
		})()`);
		assert.equal(initErr.hasCard, true);
		assert.equal(initErr.retryText, '立即重试');

		// Click retry -> recovers into full dashboard with self-explanatory CGNAT badge
		await session.evaluate(`document.querySelector('.mf-init-error .mf-primary').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 150))`);
		const loaded = await session.evaluate(`(() => ({
			model: document.querySelector('.mf-model')?.textContent,
			pubTag: document.querySelector('.mf-pub-tag')?.textContent,
			rows: document.querySelectorAll('.mf-devices-card tbody tr').length,
			rowTabIndex: document.querySelector('.mf-devices-card tbody tr')?.tabIndex
		}))()`);
		assert.equal(loaded.model, 'MaoFan Router AX6000');
		assert.equal(loaded.pubTag, '经上级 NAT');
		assert.equal(loaded.rows, 2);
		assert.equal(loaded.rowTabIndex, 0);

		// 2. Intent-driven Wi-Fi band filter + zero-match empty state reset
		await session.evaluate(`document.querySelector('.mf-wifi-row.is-clickable').click()`);
		const bandFiltered = await session.evaluate(`(() => ({
			rows: document.querySelectorAll('.mf-devices-card tbody tr').length,
			chip: document.querySelector('.mf-dev-band-chip')?.textContent
		}))()`);
		assert.equal(bandFiltered.rows, 1);
		assert.match(bandFiltered.chip, /5 GHz/);

		await session.evaluate(`(() => {
			const inp = document.querySelector('.mf-dev-filter-input');
			inp.value = 'does-not-exist';
			inp.oninput();
		})()`);
		const emptyState = await session.evaluate(`(() => ({
			visible: getComputedStyle(document.querySelector('.mf-empty')).display !== 'none',
			resetVisible: getComputedStyle(document.querySelector('.mf-empty-reset')).display !== 'none'
		}))()`);
		assert.equal(emptyState.visible, true);
		assert.equal(emptyState.resetVisible, true);
		await session.evaluate(`document.querySelector('.mf-empty-reset').click()`);
		assert.equal(await session.evaluate(`document.querySelectorAll('.mf-devices-card tbody tr').length`), 2);

		// 3. Global Command Palette: intent synonym + live device jump to Drawer
		await session.evaluate(`window.mfCommandPalette.open('无线')`);
		const cmdMatch = await session.evaluate(`document.querySelector('.mf-cmd-item-title')?.textContent`);
		assert.equal(cmdMatch, '无线');
		await session.evaluate(`(() => {
			const inp = document.querySelector('.mf-cmd-input');
			inp.value = 'MacBook Pro';
			inp.dispatchEvent(new Event('input', { bubbles: true }));
		})()`);
		await session.evaluate(`document.querySelector('.mf-cmd-item').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-drawer-backdrop')?.classList.contains('is-open')`), true);

		// 4. Optimistic device rename + rollback on error + undo on success
		await session.evaluate(`(() => {
			window.calls.failNextDeviceSave = true;
			document.querySelector('.mf-dr-edit-btn').click();
			const inp = document.querySelector('.mf-dr-input');
			inp.value = 'Should Rollback';
			Array.from(document.querySelectorAll('.mf-dr-edit-actions button')).find(b => b.textContent === '保存').click();
		})()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-dr-name')?.textContent`), 'MacBook Pro', 'failed rename rolls back immediately');

		await session.evaluate(`(() => {
			const inp = document.querySelector('.mf-dr-input');
			inp.value = 'Work MacBook';
			Array.from(document.querySelectorAll('.mf-dr-edit-actions button')).find(b => b.textContent === '保存').click();
		})()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-dr-name')?.textContent`), 'Work MacBook');
		// Click Undo in toast -> restores previous name
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-toast-btn')).find(b => b.textContent === '撤销').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-dr-name')?.textContent`), 'MacBook Pro');

		// 5. Undoable Static IP unbind
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-dr-foot-btn')).find(b => b.textContent.includes('静态 IP')).click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-dr-static-actions button')).find(b => b.textContent === '取消静态绑定').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`window.mockState.binding.bound`), false);
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-toast-btn')).find(b => b.textContent === '撤销').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		assert.equal(await session.evaluate(`window.mockState.binding.bound`), true);
		assert.equal(await session.evaluate(`window.mockState.binding.ip`), '192.168.1.101');

		// 6. Spatial continuity: Drawer -> Device Connections -> Return to Drawer
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-dr-foot-btn')).find(b => b.textContent.includes('查看该设备连接')).click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 120))`);
		const backBtnText = await session.evaluate(`document.querySelector('.mf-cm-back-btn')?.textContent`);
		assert.match(backBtnText, /返回.*MacBook Pro/);
		await session.evaluate(`document.querySelector('.mf-cm-back-btn').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 250))`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-drawer-backdrop')?.classList.contains('is-open')`), true);
		await session.evaluate(`document.querySelector('.mf-drawer-top .mf-icon-btn').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 220))`);

		// 7. Context-aware offline device defaults to 7-day chart tab
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-client-tabs button')).find(b => b.textContent.startsWith('离线')).click()`);
		await session.evaluate(`document.querySelector('.mf-devices-card tbody tr').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		const offlineTabActive = await session.evaluate(`Array.from(document.querySelectorAll('.mf-drawer .mf-seg-btn')).find(b => b.textContent === '近 7 天')?.classList.contains('is-active')`);
		assert.equal(offlineTabActive, true);
		await session.evaluate(`document.querySelector('.mf-drawer-top .mf-icon-btn').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 220))`);

		// 8. Undoable offload notice dismissal
		await session.evaluate(`document.querySelector('.mf-offload-notice-dismiss').click()`);
		assert.equal(await session.evaluate(`getComputedStyle(document.querySelector('.mf-offload-notice')).display`), 'none');
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-toast-btn')).find(b => b.textContent === '撤销').click()`);
		assert.equal(await session.evaluate(`getComputedStyle(document.querySelector('.mf-offload-notice')).display`), 'flex');

		// 9. Undoable 5-second reboot countdown (cancel prevents rebootNow)
		await session.evaluate(`document.querySelector('.mf-reboot-btn').click()`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-reboot-btn').classList.contains('is-armed')`), true);
		await session.evaluate(`Array.from(document.querySelectorAll('.mf-toast-btn')).find(b => b.textContent === '取消重启').click()`);
		assert.equal(await session.evaluate(`document.querySelector('.mf-reboot-btn').classList.contains('is-armed')`), false);
		assert.equal(await session.evaluate(`window.calls.rebootNow`), 0);

		// 10. Settings dialog progressive grouping & dirty change indicator
		await session.evaluate(`document.getElementById('mf-settings-trigger').click()`);
		await session.evaluate(`new Promise(r => setTimeout(r, 80))`);
		const setSections = await session.evaluate(`document.querySelectorAll('.mf-set-section').length`);
		assert.equal(setSections, 3);
		await session.evaluate(`(() => {
			const inp = document.querySelector('.mf-set-modal input[type="text"]:not(.mf-set-sub-input)');
			inp.value = 'MaoWrt';
			inp.dispatchEvent(new Event('input', { bubbles: true }));
		})()`);
		const dirtyText = await session.evaluate(`document.querySelector('.mf-set-dirty-pill')?.textContent`);
		assert.equal(dirtyText, '1 项待应用更改');

		// 11. Single theme-mode button cycles light -> dark -> auto and shows only active icon
		const modeCheck = await session.evaluate(`(() => {
			const btns = document.querySelectorAll('.mf-mode-switch button');
			window.maofanAppearance.setMode('light');
			const states = [];
			for (let i = 0; i < 3; i++) {
				const btn = btns[0];
				const visibleIcons = Array.from(btn.querySelectorAll('.mf-mode-ico'))
					.filter(el => getComputedStyle(el).display !== 'none')
					.map(el => el.className.baseVal);
				states.push({
					mode: document.documentElement.getAttribute('data-theme-mode'),
					dark: document.documentElement.getAttribute('data-darkmode'),
					label: btn.getAttribute('aria-label'),
					visibleIcons
				});
				btn.click();
			}
			return { count: btns.length, states, finalMode: document.documentElement.getAttribute('data-theme-mode') };
		})()`);
		assert.equal(modeCheck.count, 1, 'theme switcher renders a single button');
		assert.equal(modeCheck.states[0].mode, 'light');
		assert.equal(modeCheck.states[0].dark, 'false');
		assert.equal(modeCheck.states[0].visibleIcons.length, 1);
		assert.match(modeCheck.states[0].visibleIcons[0], /mf-mode-ico-light/);
		assert.equal(modeCheck.states[1].mode, 'dark');
		assert.equal(modeCheck.states[1].dark, 'true');
		assert.equal(modeCheck.states[1].visibleIcons.length, 1);
		assert.match(modeCheck.states[1].visibleIcons[0], /mf-mode-ico-dark/);
		assert.equal(modeCheck.states[2].mode, 'auto');
		assert.equal(modeCheck.states[2].visibleIcons.length, 1);
		assert.match(modeCheck.states[2].visibleIcons[0], /mf-mode-ico-auto/);
		assert.equal(modeCheck.finalMode, 'light');
	});
