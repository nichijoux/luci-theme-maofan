import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sourceDir = new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/', import.meta.url);

class Element {
	constructor(tag, cls = '', text = '') {
		this.tag = tag;
		this.className = cls;
		this.textContent = text;
		this.children = [];
		this.attributes = {};
		this.dataset = {};
		this.events = {};
		this.value = '';
		this.style = { setProperty() {}, removeProperty() {} };
		this.classList = {
			contains: name => this.className.split(/\s+/).includes(name),
			add: name => this.classList.toggle(name, true),
			remove: name => this.classList.toggle(name, false),
			toggle: (name, enabled) => {
				const names = new Set(this.className.split(/\s+/).filter(Boolean));
				if (enabled ?? !names.has(name)) names.add(name); else names.delete(name);
				this.className = [...names].join(' ');
			}
		};
	}
	appendChild(child) { child.remove(); this.children.push(child); child.parentNode = this; return child; }
	replaceChildren(...nodes) { this.children.forEach(n => { n.parentNode = null; }); this.children = []; nodes.forEach(n => this.appendChild(n)); }
	insertBefore(node, cursor) {
		node.remove();
		const index = cursor ? this.children.indexOf(cursor) : this.children.length;
		this.children.splice(index, 0, node); node.parentNode = this;
	}
	removeChild(node) { node.remove(); }
	remove() {
		if (this.parentNode) {
			const siblings = this.parentNode.children;
			siblings.splice(siblings.indexOf(this), 1); this.parentNode = null;
		}
	}
	get firstChild() { return this.children[0] || null; }
	get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
	setAttribute(key, value) { this.attributes[key] = String(value); if (key === 'class') this.className = value; }
	getAttribute(key) { return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null; }
	removeAttribute(key) { delete this.attributes[key]; }
	addEventListener(name, fn) { (this.events[name] ||= new Set()).add(fn); }
	removeEventListener(name, fn) { this.events[name]?.delete(fn); }
	dispatch(name, event = {}) { this.events[name]?.forEach(fn => fn(event)); this['on' + name]?.(event); }
	getBoundingClientRect() { return { left: 0, top: 0, width: 720, height: 218, bottom: 218, right: 720 }; }
	focus() {}
	select() {}
	setSelectionRange() {}
	scrollIntoView() {}
	contains(node) { return this === node || this.children.some(n => n.contains(node)); }
}

function nodes(root) { return [root, ...root.children.flatMap(nodes)]; }
function byClass(root, cls) { return nodes(root).find(n => n.classList.contains(cls)); }
function button(root, label) { return nodes(root).find(n => n.tag === 'button' && n.textContent === label); }
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function runtime(overrides = {}) {
	const document = new Element('document');
	document.body = new Element('body'); document.head = new Element('head');
	document.documentElement = new Element('html');
	document.createElement = tag => new Element(tag);
	document.createElementNS = (_, tag) => new Element(tag);
	document.createTextNode = text => new Element('#text', '', text);
	document.getElementById = id => [...nodes(document.head), ...nodes(document.body)].find(n => n.id === id);
	document.querySelectorAll = () => [];
	document.execCommand = () => true;
	const window = new Element('window');
	window.isSecureContext = true;
	window.location = {};
	const frames = new Map(), timers = new Map();
	let nextId = 0;
	const navigator = {};
	const env = {
		document, window, navigator, L: { resource: () => '/resources' },
		MutationObserver: class { observe() {} disconnect() {} },
		requestAnimationFrame: fn => { frames.set(++nextId, fn); return nextId; },
		cancelAnimationFrame: id => frames.delete(id),
		setTimeout: (fn, delay) => { timers.set(++nextId, { fn, delay }); return nextId; },
		clearTimeout: id => timers.delete(id),
		baseclass: { extend: value => value },
		...overrides
	};
	const cache = new Map();
	function load(name) {
		if (cache.has(name)) return cache.get(name);
		const source = readFileSync(new URL(name + '.js', sourceDir), 'utf8');
		const scope = { ...env };
		for (const match of source.matchAll(/'require maofan\.([\w_]+) as (\w+)';/g)) scope[match[2]] = load(match[1]);
		const result = new Function(...Object.keys(scope), source)(...Object.values(scope));
		cache.set(name, result);
		return result;
	}
	return {
		load, document, window, navigator, frames, timers,
		flushFrames() { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn()); },
		tick() {
			const timer = [...timers].find(([, value]) => value.delay === 3000);
			assert.ok(timer, 'dashboard should schedule its next refresh');
			timers.delete(timer[0]); return timer[1].fn();
		}
	};
}

test('dashboard HW/SFE accounting notice follows snapshots, persists dismissal and stays inside clients card', async () => {
	const rt = runtime();
	const storage = new Map();
	rt.window.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
	let data = snapshot();
	data.board = { model: 'Default string To Be Filled By O.E.M.', cpu_model: 'Intel N100', arch: 'x86_64' };
	data.features = { offload: { enabled: true, mode: 'hw' } };
	const root = new Element('div'); root.isConnected = true; rt.document.body.appendChild(root);
	const stop = rt.load('dashboard').mount(root, { snapshot: async () => data });
	await settle();
	const card = byClass(root, 'mf-devices-card');
	const notice = byClass(card, 'mf-offload-notice');
	assert.ok(notice, 'notice belongs to the clients card');
	assert.equal(notice.style.display, '');
	assert.equal(byClass(root, 'mf-model').textContent, 'Intel N100 · x86_64');
	assert.match(byClass(notice, 'mf-offload-notice-text').textContent, /硬件加速.*偏低或为 0/);
	data = { ...data, time: 1003, features: { offload: { enabled: true, mode: 'sw' } } };
	await rt.tick(); await settle();
	assert.equal(notice.style.display, 'none');
	data = { ...data, time: 1006, features: { offload: { enabled: true, mode: 'sfe' } } };
	await rt.tick(); await settle();
	assert.equal(notice.style.display, '');
	assert.match(byClass(notice, 'mf-offload-notice-text').textContent, /SFE 加速/);
	byClass(notice, 'mf-offload-notice-dismiss').onclick();
	assert.equal(notice.style.display, 'none');
	await rt.tick(); await settle();
	assert.equal(notice.style.display, 'none', 'polling does not undo dismissal');
	stop();
	const stopAgain = rt.load('dashboard').mount(root, { snapshot: async () => data });
	await settle();
	assert.equal(byClass(root, 'mf-offload-notice').style.display, 'none', 'remount reads persisted dismissal');
	stopAgain();
});

test('offload notice tolerates unavailable storage and distinguishes support from enablement', () => {
	const rt = runtime();
	Object.defineProperty(rt.window, 'localStorage', { get() { throw new Error('denied'); } });
	const notice = rt.load('offload_notice').create();
	for (const state of [undefined, {}, { offload: { mode: 'hw', enabled: false } },
		{ offload: { mode: 'off', enabled: false, supported: { hw: true, sfe: true } } },
		{ offload: { mode: 'sw', enabled: true } }, { offload: { mode: 'unknown', enabled: true } }]) {
		notice.update(state);
		assert.equal(notice.el.style.display, 'none');
	}
	notice.update({ offload: { mode: 'hw', enabled: true } });
	assert.equal(notice.el.style.display, '');
	const dismiss = byClass(notice.el, 'mf-offload-notice-dismiss');
	assert.equal(dismiss.type, 'button');
	assert.match(dismiss.getAttribute('aria-label'), /统计说明/);
	dismiss.onclick();
	notice.update({ offload: { mode: 'sfe', enabled: true } });
	assert.equal(notice.el.style.display, 'none', 'in-memory dismissal works even when storage is denied');
});

test('frontend board fallback removes raw DMI placeholders while preserving meaningful names', () => {
	const board = runtime().load('board_info');
	for (const value of ['None None', 'None / Default string / O.E.M.', '(None) [Default string] {O.E.M.}', ' : None ; O.E.M. | '])
		assert.equal(board.clean(value), '', `combined placeholder removed: ${value}`);
	assert.equal(board.clean('ACME O.E.M.'), 'ACME');
	assert.equal(board.clean('ACME / None / O.E.M.'), 'ACME');
	for (const value of ['NoneSuch', 'OEMBoard', 'UnknownBox', 'Not SpecifiedPro', 'Default stringer', 'ACME_None'])
		assert.equal(board.clean(value), value, `meaningful word preserved: ${value}`);
	assert.equal(board.model({ model: 'None / Default string / O.E.M.', cpu_model: 'Intel N100' }), 'Intel N100');
	assert.equal(board.model({ model: 'Default string Default string', release: { target: 'x86/64', distribution: 'OpenWrt' } }), 'x86/64 · OpenWrt');
	assert.equal(board.model({ model: 'System Manufacturer System Product Name', release: { description: 'ImmortalWrt 21.02' } }), 'ImmortalWrt 21.02');
	assert.equal(board.model({ model: '  Acme Default string Mini PC ' }), 'Acme Mini PC');
	assert.equal(board.model({ model: 'ASUS PRIME B660M-A D4' }), 'ASUS PRIME B660M-A D4');
	assert.equal(board.model({ model: 'To Be Filled By O.E.M.', system: 'Intel N100' }), 'Intel N100');
	assert.equal(board.model({ model: 'N/A', cpu_model: 123 }), 'OpenWrt');
	assert.equal(board.model(), 'OpenWrt');
});

function helpers(rt) {
	const dom = rt.load('dom'), control = rt.load('dashboard_controls').create();
	return {
		...control, icon: rt.load('icons').icon, guessIcon: rt.load('format').guessDeviceIcon,
		copyText: dom.copyText, formatWanProto: rt.load('format').formatWanProto
	};
}

function device(mac = 'aa:bb:cc:dd:ee:ff') {
	return {
		client: { mac, name: 'Phone', ip: '192.168.1.2', state: 'REACHABLE' },
		rx: 100, tx: 20, history: [[1, 2], [3, 4]], t: { rx: 10, tx: 5 }, todayT: { rx: 5, tx: 2 }
	};
}

function snapshot(time = 1000) {
	return {
		time, uptime: time, board: { model: 'Test Router' },
		wan: { up: true, device: 'eth0', proto: 'dhcp', ipv4: '192.168.0.2' },
		clients: [device().client], offline_clients: [], counters: { rx: time * 100, tx: time * 10 },
		ports: [{ name: 'eth0', label: 'WAN', role: 'wan', up: true, speed: 1000 }],
		radios: [{ ssid: 'Test Wi-Fi', band: '5 GHz', clients: 1, htmode: 'HE80' }],
		accounting: { available: true, rates: { [device().client.mac]: { rx: 100, tx: 20, h: device().history } } }
	};
}

test('dashboard distinguishes queued probes, failed launches and missing ss, then recovers', async () => {
	const rt = runtime(), root = new Element('div');
	root.isConnected = true;
	rt.document.body.appendChild(root);
	const data = snapshot();
	Object.assign(data.accounting, { source: 'conntrack', ss_state: 'missing', ct_scan_ms: 118 });
	data.jobs = { nat: { time: 999, reason: 'launch', code: 126 } };
	data.nat = { type: 'full-cone', public_ip: '203.0.113.7', time: 980 };
	const stop = rt.load('dashboard').mount(root, { snapshot: async () => data });
	await settle();
	const summary = byClass(root, 'mf-telemetry-summary'), body = byClass(root, 'mf-telemetry-body');
	assert.match(summary.textContent, /透明代理统计受限.*1 项任务失败/);
	assert.match(body.textContent, /未安装可选工具 ss/);
	assert.match(body.textContent, /进程启动失败（退出码 126）/);
	assert.ok(nodes(root).some(n => n.textContent === '进程启动失败'));
	data.nat_running = true;
	await rt.tick(); await settle();
	assert.ok(nodes(root).some(n => n.textContent === '检测中…'));
	data.nat_running = false;
	data.jobs.nat = { time: 1000, reason: 'ok', code: 0 };
	data.accounting.ss_state = 'available';
	await rt.tick(); await settle();
	assert.doesNotMatch(summary.textContent, /受限|失败/);
	assert.match(body.textContent, /已启用/);
	stop();
});

test('dashboard shows runtime acceleration providers and recovers after repeated gateway misses', async () => {
	const rt = runtime(), root = new Element('div');
	root.isConnected = true;
	rt.document.body.appendChild(root);
	let data = snapshot();
	data.wan.gateway = '192.168.0.1';
	data.wan.gateway_latency_miss = 2;
	data.features = {
		offload: { enabled: true, mode: 'hw', label: 'NSS 硬件加速' },
		fullcone: { enabled: true, provider: 'flowcone' }
	};
	const stop = rt.load('dashboard').mount(root, { snapshot: async () => data });
	await settle();
	const latency = byClass(root, 'mf-gw-lat-pill');
	assert.equal(latency.textContent, '检测中');
	assert.match(byClass(root, 'mf-offload-notice-text').textContent, /NSS 硬件加速/);
	const labels = () => nodes(root).filter(n => n.classList.contains('mf-feat-v')).map(n => n.textContent);
	assert.deepEqual(labels(), ['NSS 硬件加速', '未检测', 'FlowCone']);
	data = { ...data, time: 1003, wan: { ...data.wan, gateway_latency_miss: 3 },
		features: { offload: { enabled: true, mode: 'sfe', label: 'ECM 加速' } } };
	await rt.tick();
	assert.equal(labels()[0], 'ECM 加速');
	assert.equal(latency.textContent, '不可用');
	data = { ...data, time: 1006, wan: { ...data.wan, gateway_latency_miss: 0, gateway_latency_ms: 0.3 } };
	await rt.tick();
	assert.equal(latency.textContent, '<1 ms');
	data = snapshot(1009);
	await rt.tick();
	assert.equal(latency.textContent, '—');
	stop();
});

test('period cells identify an individual seven-day fallback and drop the hint after nlbwmon recovers', async () => {
	const rt = runtime(), root = new Element('div');
	rt.document.body.appendChild(root);
	root.isConnected = true;
	const data = snapshot(), mac = data.clients[0].mac;
	data.accounting.period = '本月';
	data.accounting.totals = { [mac]: { rx: 123, tx: 456, period: '近 7 天' } };
	const stop = rt.load('dashboard').mount(root, { snapshot: async () => data });
	await settle();
	const total = byClass(root, 'mf-total-cell');
	assert.doesNotMatch(total.textContent, /\*$/);
	button(root, '本月').onclick();
	assert.match(total.textContent, /\*$/);
	assert.match(total.getAttribute('data-mf-tooltip'), /近 7 天/);
	data.accounting.totals[mac] = { rx: 500, tx: 700 };
	data.time += 3;
	await rt.tick();
	assert.doesNotMatch(total.textContent, /\*$/);
	assert.equal(total.getAttribute('data-mf-tooltip'), null);
	stop();
});

test('network controls explain when the displayed engine is managed by another service', async () => {
	const rt = runtime();
	const features = rt.load('network_features').create({
		networkGet: async () => ({ ok: true, choices: ['off', 'sw'], value: 'off' })
	}, () => {});
	features.update({ offload: { mode: 'hw', enabled: true, provider: 'nss', label: 'NSS 硬件加速' },
		fullcone: { provider: 'flowcone', enabled: true } });
	const tiles = nodes(features.el).filter(n => n.classList.contains('mf-feat-tile'));
	tiles[0].onclick();
	await settle();
	assert.match(byClass(features.el, 'mf-set-hint').textContent, /NSS/);
	tiles[2].onclick();
	await settle();
	assert.match(byClass(features.el, 'mf-set-hint').textContent, /FlowCone/);
	features.update({ fullcone: { enabled: true } });
	assert.doesNotMatch(byClass(features.el, 'mf-set-hint').textContent, /FlowCone/);
});

test('line charts reuse static nodes, skip identical data, batch hover and survive view switches', () => {
	const rt = runtime(), container = new Element('div');
	const chart = rt.load('charts').createTrafficChart(container);
	const data = [{ time: 100, rx: 10, tx: 20 }, { time: 103, rx: 30, tx: 40 }];
	chart.update(data, 900);
	const svg = container.children[0], tooltip = container.children[1];
	const [, grid, areas, lines, axes] = svg.children;
	const gridNode = grid.firstChild, axisNode = axes.firstChild, path = lines.firstChild;
	chart.update(structuredClone(data), 900);
	assert.equal(lines.firstChild, path);
	assert.equal(grid.firstChild, gridNode);
	chart.update([...data, { time: 106, rx: 50, tx: 60 }], 900);
	assert.equal(grid.firstChild, gridNode);
	assert.equal(axes.firstChild, axisNode);
	assert.notEqual(lines.firstChild, path);
	assert.ok(areas.children.length > 0);
	const tipNodes = [...tooltip.children];
	for (let i = 0; i < 20; i++) svg.dispatch('mousemove', { clientX: 704.1 + i / 10 });
	assert.equal(rt.frames.size, 1);
	rt.flushFrames();
	assert.equal(tooltip.style.display, '');
	assert.deepEqual(tooltip.children, tipNodes);
	assert.equal(tooltip.firstChild.textContent, new Date(106000).toTimeString().slice(0, 8));
	chart.updateBars('today', {});
	const bar = lines.firstChild;
	chart.updateBars('today', {});
	assert.equal(lines.firstChild, bar);
	chart.update([...data, { time: 106, rx: 50, tx: 60 }], 900);
	assert.equal(grid.children.length, 5);
	assert.equal(axes.children.length, 11);
	chart.update([], 900);
	assert.match(axes.firstChild.textContent, /正在采集/);
	chart.update(data, 900);
	assert.equal(axes.children.length, 11);
	svg.dispatch('mousemove', { clientX: 706 });
	chart.destroy();
	assert.equal(rt.frames.size, 0);
	chart.update(data, 900);
});

test('device sparklines cache each direction independently and rows remain selectable after sorting', () => {
	const rt = runtime(), dom = rt.load('dom');
	const ui = Object.fromEntries(['tableBody', 'colAccessTh', 'colDownTh', 'colUpTh', 'colLastSeenTh', 'toggleMoreBtn', 'rowBottom'].map(key => [key, dom.el('div')]));
	const rows = new Map(), opened = [];
	const table = rt.load('dashboard_devices').create(ui, rows, mac => opened.push(mac));
	const a = device(), b = device('11:22:33:44:55:66');
	const options = { showAllDevices: true, trafficPeriodMode: 'today' };
	table.update([a, b], false, 1000, true, options);
	const entry = rows.get(a.client.mac), down = entry.downSpark.firstChild, up = entry.upSpark.firstChild;
	table.update([b, structuredClone(a)], false, 1000, true, options);
	assert.equal(entry.downSpark.firstChild, down);
	assert.equal(entry.upSpark.firstChild, up);
	assert.equal(ui.tableBody.firstChild, rows.get(b.client.mac).tr);
	entry.tr.onclick(); assert.deepEqual(opened, [a.client.mac]);
	a.history[1][0]++;
	table.update([a], false, 1000, true, options);
	assert.notEqual(entry.downSpark.firstChild, down);
	assert.equal(entry.upSpark.firstChild, up);
	assert.equal(rows.size, 1);
	table.update([a], true, 1000, true, options);
	assert.equal(entry.downTd.style.display, 'none');
	table.update([a], false, 1000, true, options);
	assert.equal(entry.upSpark.firstChild, up);
});

test('ports and radios skip equal snapshots and invalidate on changes or empty transitions', () => {
	const rt = runtime();
	const ui = Object.fromEntries(['portsCard', 'portsActivePill', 'hwPortsRow', 'ethStripEl', 'portsDivider', 'usbStripEl', 'wifiCard', 'quickCard', 'wifiListEl'].map(key => [key, new Element('div')]));
	const panel = rt.load('dashboard_panels').create(ui), data = snapshot();
	panel.updatePorts(data.ports, []); panel.updateRadios(data.radios);
	const port = ui.ethStripEl.firstChild, radio = ui.wifiListEl.firstChild;
	panel.updatePorts(structuredClone(data.ports), []); panel.updateRadios(structuredClone(data.radios));
	assert.equal(ui.ethStripEl.firstChild, port); assert.equal(ui.wifiListEl.firstChild, radio);
	data.ports[0].speed = 100; data.radios[0].clients++;
	panel.updatePorts(data.ports, []); panel.updateRadios(data.radios);
	assert.notEqual(ui.ethStripEl.firstChild, port); assert.notEqual(ui.wifiListEl.firstChild, radio);
	panel.updatePorts([], []); panel.updateRadios([]);
	assert.equal(ui.portsCard.style.display, 'none'); assert.equal(ui.wifiCard.style.display, 'none');
	panel.updatePorts(data.ports, []); panel.updateRadios(data.radios);
	assert.equal(ui.portsCard.style.display, ''); assert.equal(ui.wifiCard.style.display, '');
});

test('drawer realtime cache invalidates on data, device and tab changes', () => {
	const rt = runtime(), root = new Element('div');
	const drawer = rt.load('drawer').createDeviceDrawer(root, {}, helpers(rt), {}), item = device();
	drawer.open(item);
	const chart = byClass(root, 'mf-dr-chart-wrap'), initial = chart.firstChild;
	drawer.sync([structuredClone(item)]); assert.equal(chart.firstChild, initial);
	item.history[0][1]++;
	drawer.sync([item]); assert.notEqual(chart.firstChild, initial);
	button(root, '近 7 天').onclick();
	const daily = chart.firstChild;
	drawer.sync([item]); assert.equal(chart.firstChild, daily);
	button(root, '实时趋势').onclick(); assert.notEqual(chart.firstChild, daily);
	const realtime = chart.firstChild;
	drawer.open(device('11:22:33:44:55:66')); assert.notEqual(chart.firstChild, realtime);
	drawer.close();
});

test('dashboard mounts all LuCI modules, reuses CSS and stops pending refreshes after cleanup', async () => {
	const rt = runtime(), dashboard = rt.load('dashboard');
	const root = new Element('div'); root.isConnected = true;
	rt.document.body.appendChild(root);
	const stop = dashboard.mount(root, { snapshot: async () => snapshot() });
	await settle();
	assert.equal(byClass(root, 'mf-model')?.textContent, 'Test Router');
	assert.equal(byClass(root, 'mf-notice')?.style.display, 'none');
	assert.ok(byClass(root, 'mf-dev-name'));
	await rt.tick();
	assert.equal(byClass(root, 'mf-notice')?.style.display, 'none');
	const root2 = new Element('div');
	let resolveSnapshot;
	const stop2 = dashboard.mount(root2, { snapshot: () => new Promise(resolve => { resolveSnapshot = resolve; }) });
	assert.equal(rt.document.head.children.length, 1);
	stop(); stop();
	assert.equal(rt.document.head.children.length, 1);
	stop2();
	assert.equal(rt.document.head.children.length, 0);
	resolveSnapshot(snapshot()); await settle();
	assert.equal(byClass(root2, 'mf-model'), undefined);
	assert.equal([...rt.timers.values()].some(t => t.delay === 3000), false);
});

test('connection monitor serializes reopen, stops hidden polling and discards late replies', async () => {
	const rt = runtime(), pending = [], seen = [];
	const api = { connections: options => new Promise(resolve => pending.push({ options, resolve })) };
	const state = { ip: 'first', proto: 'all', status: 'all' };
	const monitor = rt.load('connections_ui').createMonitor(api, state, helpers(rt),
		data => seen.push(data.summary.total), assert.fail, () => {});
	monitor.start();
	monitor.stop();
	state.ip = 'second';
	monitor.start();
	assert.equal(pending.length, 1);
	pending.shift().resolve({ summary: { total: 1 } }); await settle();
	assert.deepEqual(seen, []);
	assert.equal(pending[0].options.ip, 'second');
	pending.shift().resolve({ summary: { total: 2 } }); await settle();
	assert.equal(rt.timers.size, 1);
	rt.document.hidden = true;
	rt.document.dispatch('visibilitychange');
	assert.equal(rt.timers.size, 0);
	rt.document.hidden = false;
	rt.document.dispatch('visibilitychange');
	assert.equal(pending.length, 1);
	monitor.stop();
	pending.shift().resolve({ summary: { total: 3 } }); await settle();
	assert.deepEqual(seen, [2]);
	assert.equal(rt.timers.size, 0);
	assert.equal(rt.document.events.visibilitychange.size, 0);
});

test('extracted static IP form preserves DHCP and device-gateway save payloads', async () => {
	for (const mode of ['dhcp', 'device-gateway']) {
		const rt = runtime(), item = device(), requests = [];
		let saved = 0;
		const panel = rt.load('drawer_static_ip').create({
			staticIpGet: async () => ({ ok: true, mode, binding: {}, presets: [] }),
			staticIpSave: async payload => { requests.push(payload); return { ok: true }; }
		}, helpers(rt), { onSaved: () => saved++ }, () => item, () => {}, () => {});
		panel.toggle(true); await settle();
		const inputs = nodes(panel.el).filter(n => n.tag === 'input');
		assert.equal(inputs[0].value, item.client.ip);
		inputs[0].value = '192.168.1.100'; inputs[1].value = 'Phone alias';
		button(panel.el, '保存并生效').onclick(); await settle();
		assert.deepEqual(requests, [{
			mac: item.client.mac, action: 'save', ip: '192.168.1.100', name: 'Phone alias',
			gateway_mode: 'inherit', dns_mode: 'inherit', dns: ''
		}]);
		assert.equal(saved, 1);
		assert.equal(button(panel.el, '保存并生效').disabled, false);
		panel.reset(); assert.equal(panel.isOpen(), false);
	}
});

test('switching devices invalidates pending static IP loads and stale errors', async () => {
	const rt = runtime(), pending = [];
	let item = device();
	const panel = rt.load('drawer_static_ip').create({
		staticIpGet: () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
	}, helpers(rt), {}, () => item, () => {}, () => {});
	panel.toggle(true);
	panel.reset(); item = device('11:22:33:44:55:66'); item.client.ip = '192.168.1.3';
	panel.toggle(true);
	assert.equal(pending.length, 2);
	pending[1].resolve({ ok: true, binding: {} }); await settle();
	const input = nodes(panel.el).find(n => n.tag === 'input');
	assert.equal(input.value, '192.168.1.3');
	pending[0].reject(Error('stale device')); await settle();
	assert.equal(input.value, '192.168.1.3');
	assert.equal(byClass(panel.el, 'mf-dr-static-msg').style.display, 'none');
});

test('failed device RPC rolls back optimistic state without overwriting a reopened editor', async () => {
	const rt = runtime(), root = new Element('div'), first = device(), second = device('11:22:33:44:55:66');
	let reject;
	const drawer = rt.load('drawer').createDeviceDrawer(root, {
		deviceSave: () => new Promise((_, fail) => { reject = fail; })
	}, helpers(rt), {});
	drawer.open(first);
	byClass(root, 'mf-dr-edit-btn').onclick();
	const input = byClass(root, 'mf-dr-input');
	input.value = 'Changed';
	const save = button(root, '保存').onclick();
	assert.equal(first.client.name, 'Changed');
	drawer.open(second);
	byClass(root, 'mf-dr-edit-btn').onclick();
	input.value = 'Next device';
	reject(Error('offline'));
	await save;
	assert.equal(first.client.name, 'Phone');
	assert.equal(input.value, 'Next device');
	assert.equal(byClass(root, 'mf-dr-edit-err').style.display, 'none');
	assert.equal(byClass(root, 'mf-dr-edit-panel').style.display, '');
});

test('static IP saves cannot overwrite another device or misreport a failed reread as a failed save', async () => {
	const rt = runtime();
	let item = device(), saved = 0, complete, failRead = false;
	const panel = rt.load('drawer_static_ip').create({
		staticIpGet: async mac => {
			if (failRead) throw Error('offline');
			return { ok: true, binding: { ip: mac === item.client.mac ? item.client.ip : '192.168.1.2' } };
		},
		staticIpSave: () => new Promise(resolve => { complete = resolve; })
	}, helpers(rt), { onSaved: () => saved++ }, () => item, () => {}, () => {});
	panel.toggle(true); await settle();
	const input = byClass(panel.el, 'mf-dr-input');
	input.value = '300.1.1.1';
	button(panel.el, '保存并生效').onclick();
	assert.equal(complete, undefined, 'invalid octet never reaches RPC');
	input.value = '192.168.1.25';
	button(panel.el, '保存并生效').onclick();
	panel.reset(); item = device('11:22:33:44:55:66'); item.client.ip = '192.168.1.7';
	panel.toggle(true); await settle();
	complete({ ok: true }); await settle();
	assert.equal(input.value, '192.168.1.7');
	assert.equal(byClass(panel.el, 'mf-dr-static-msg').style.display, 'none');
	button(panel.el, '保存并生效').onclick();
	failRead = true;
	complete({ ok: true }); await settle();
	assert.equal(saved, 2);
	assert.match(byClass(panel.el, 'mf-dr-static-msg-text').textContent, /已保存/);
	assert.equal(byClass(panel.el, 'mf-dr-static-retry').style.display, '');
});

test('clipboard fallback reports actual success, removes temporary nodes and shares last-seen formatting', async () => {
	const rt = runtime(), dom = rt.load('dom'), trigger = new Element('button');
	rt.navigator.clipboard = { writeText: async () => { throw Error('denied'); } };
	assert.equal(await dom.copyText('192.168.1.2', trigger), true);
	assert.ok(trigger.classList.contains('is-copied'));
	assert.equal(rt.document.body.children.length, 0);
	rt.document.execCommand = () => false;
	assert.equal(await dom.copyText('value'), false);
	rt.document.execCommand = () => { throw Error('copy unavailable'); };
	assert.equal(await dom.copyText('value'), false);
	assert.equal(rt.document.body.children.length, 0);
	assert.equal(await dom.copyText(''), false);
	const format = rt.load('format');
	assert.equal(format.formatLastSeen(null, 1000), '近期曾在线');
	assert.equal(format.formatLastSeen(990, 1000), '刚刚离线');
	assert.match(format.formatLastSeen(1000, 2000), /^16 分钟前/);
});

function iconPath(box) { return box.firstChild?.children[0]?.attributes.d; }
function expectedPath(rt, key) { return rt.load('icons').icon(key).children[0].attributes.d; }
function deviceViews(rt, item) {
	const dom = rt.load('dom');
	const ui = Object.fromEntries(['tableBody', 'colAccessTh', 'colDownTh', 'colUpTh', 'colLastSeenTh', 'toggleMoreBtn'].map(key => [key, dom.el('div')]));
	const rows = new Map(), root = dom.el('div');
	const table = rt.load('dashboard_devices').create(ui, rows, () => {});
	const drawer = rt.load('drawer').createDeviceDrawer(root, {}, helpers(rt), {});
	drawer.open(item);
	function update() {
		table.update([item], false, 1000, true, { showAllDevices: true, trafficPeriodMode: 'today' });
		drawer.sync([item]);
	}
	update();
	return { update, boxes: [rows.get(item.client.mac).devIcoBox, byClass(root, 'mf-dr-big-ico')] };
}

test('list and drawer share manual, enabled OUI, name and generic icon priority', () => {
	for (const enabled of [true, false, undefined]) {
		for (const manual of ['desktop', 'appliance', 'camera', 'printer', 'docker', 'router', 'devices', 'auto', '', 'invalid', 'info']) {
			const rt = runtime(), item = device();
			Object.assign(item.client, { name: 'HP-LaserJet', icon: manual, oui_icon: '/luci-static/resources/oui/acme.svg', oui_vendor: 'Acme' });
			item.ouiIcons = enabled;
			const views = deviceViews(rt, item);
			const validManual = ['desktop', 'appliance', 'camera', 'printer', 'docker', 'router', 'devices'].includes(manual);
			for (const box of views.boxes) {
				if (!validManual && enabled === true) {
					assert.equal(box.firstChild.tag, 'img');
					assert.equal(box.firstChild.src, item.client.oui_icon);
				} else {
					assert.equal(iconPath(box), expectedPath(rt, validManual ? manual : 'printer'));
				}
			}
			item.client.name = 'unknown'; item.client.icon = 'auto'; delete item.client.oui_icon;
			views.update();
			for (const box of views.boxes) assert.equal(iconPath(box), expectedPath(rt, 'devices'));
		}
	}
});

test('both views reject external, traversal, event and parameter injection paths', () => {
	const attacks = ['https://evil/acme.svg', '//evil/acme.svg', 'data:image/svg+xml,<svg/>', 'javascript:alert(1)',
		'/luci-static/resources/oui/../acme.svg', '/luci-static/resources/oui/%2e%2e/acme.svg',
		'/luci-static/resources/oui//acme.svg', '/luci-static/resources/oui/./acme.svg',
		'/luci-static/resources/oui/acme.svg?x=1', '/luci-static/resources/oui/acme.svg#x',
		'/luci-static/resources/oui/acme.svg" onerror="alert(1)', '/luci-static/resources/oui/acme.svg\n',
		'/luci-static/resources/oui/acme\\logo.svg', '/luci-static/resources/oui/acme.gif',
		'/luci-static/resources/oui/acme\0.svg', '/LUCI-STATIC/RESOURCES/OUI/acme.svg',
		'/luci-static/resources/oui/' + 'a'.repeat(240) + '.png'];
	for (const path of attacks) {
		const rt = runtime(), item = device();
		item.ouiIcons = true; item.client.oui_icon = path;
		for (const box of deviceViews(rt, item).boxes) {
			assert.equal(iconPath(box), expectedPath(rt, 'phone'), path);
			assert.equal(box.getAttribute('data-mf-tooltip'), null);
			assert.equal(box.getAttribute('title'), null);
		}
	}
});

test('image failures fall back, avoid polling retries and clear obsolete brand hints', () => {
	const rt = runtime(), item = device();
	item.ouiIcons = true;
	Object.assign(item.client, { name: 'smart-camera', oui_icon: '/luci-static/resources/oui/broken.svg', oui_vendor: 'Old Brand' });
	const views = deviceViews(rt, item);
	views.boxes[0].firstChild.onerror(); views.update();
	for (const box of views.boxes) {
		assert.equal(iconPath(box), expectedPath(rt, 'camera'));
		assert.equal(box.getAttribute('data-mf-tooltip'), null);
	}
	const fallback = views.boxes[0].firstChild;
	views.update(); assert.equal(views.boxes[0].firstChild, fallback);
	item.client.oui_icon = '/luci-static/resources/oui/brands/new.PNG'; item.client.oui_vendor = 'New Brand';
	views.update();
	const oldImage = views.boxes[0].firstChild;
	for (const box of views.boxes) {
		assert.equal(box.firstChild.tag, 'img');
		assert.match(box.getAttribute('data-mf-tooltip'), /New Brand/);
		assert.equal(box.getAttribute('title'), null);
	}
	delete item.client.oui_vendor; views.update();
	for (const box of views.boxes) assert.equal(box.getAttribute('data-mf-tooltip'), null);
	item.client.oui_icon = '/luci-static/resources/oui/third.svg'; views.update();
	oldImage.onerror();
	assert.equal(views.boxes[0].firstChild.src, item.client.oui_icon, 'stale image error must not replace the new Logo');
	item.ouiIcons = false; views.update();
	for (const box of views.boxes) { assert.equal(box.getAttribute('data-mf-tooltip'), null); assert.equal(box.firstChild.tag, 'svg'); }
});

test('Logo failure memory is limited and retries after its short TTL', () => {
	let now = 0;
	const rt = runtime({ Date: { now: () => now } }), icons = rt.load('icons');
	const client = { name: 'camera', oui_icon: '/luci-static/resources/oui/first.svg' };
	const box = new Element('div');
	icons.renderDeviceIcon(box, client, true); box.firstChild.onerror();
	icons.renderDeviceIcon(box, client, true); assert.equal(box.firstChild.tag, 'svg');
	now = 60001;
	icons.renderDeviceIcon(box, client, true); assert.equal(box.firstChild.tag, 'img', 'expired failures must retry');
	box.firstChild.onerror();
	for (let i = 0; i < 128; i++) {
		const other = new Element('div');
		icons.renderDeviceIcon(other, { name: 'camera', oui_icon: '/luci-static/resources/oui/failed-' + i + '.svg' }, true);
		other.firstChild.onerror();
	}
	icons.renderDeviceIcon(box, client, true);
	assert.equal(box.firstChild.tag, 'img', 'oldest failure must be evicted after the bound is reached');
});

test('settings toggle redraws list and open drawer before the next snapshot', async () => {
	const rt = runtime(), root = new Element('div'), data = snapshot();
	root.isConnected = true; rt.document.body.appendChild(root);
	data.settings = { oui_icons: false };
	data.clients[0].oui_icon = '/luci-static/resources/oui/acme.svg';
	data.clients[0].oui_vendor = 'Acme';
	let snapshots = 0;
	const stop = rt.load('dashboard').mount(root, {
		snapshot: async () => { snapshots++; return data; },
		settingsSave: async options => ({ ok: true, settings: { oui_icons: options.oui_icons } })
	});
	await settle();
	byClass(root, 'mf-dev-name').parentNode.parentNode.parentNode.parentNode.onclick();
	const boxes = [byClass(root, 'mf-dev-ico-box'), byClass(root, 'mf-dr-big-ico')];
	for (const enabled of [true, false, true]) {
		rt.window.dispatch('maofan-open-settings');
		const label = nodes(root).find(n => n.tag === 'label' && n.children.some(c => c.textContent.startsWith('使用系统 OUI')));
		label.firstChild.checked = enabled;
		await button(byClass(root, 'mf-set-modal'), '保存并应用').onclick(); await settle();
		for (const box of boxes) assert.equal(box.firstChild.tag, enabled ? 'img' : 'svg');
		assert.equal(snapshots, 1, 'preference change should render without waiting for another snapshot');
	}
	stop();
});

test('drawer sends all new manual choices and restores the persisted choice on reopen', async () => {
	for (const [key, label] of [['desktop', '台式机'], ['appliance', '空调/家电'], ['camera', '摄像头'], ['printer', '打印机'], ['docker', '虚拟机/容器'], ['router', '路由器'], ['devices', '其他设备'], ['auto', '自动']]) {
		const rt = runtime(), root = new Element('div'), item = device(), requests = [];
		const drawer = rt.load('drawer').createDeviceDrawer(root, {
			deviceSave: async (...args) => { requests.push(args); return { ok: true }; }
		}, helpers(rt), {});
		drawer.open(item);
		byClass(root, 'mf-dr-edit-btn').onclick();
		const choice = nodes(root).find(n => n.classList.contains('mf-icon-opt') && n.children.some(c => c.textContent === label));
		choice.onclick();
		assert.equal(choice.attributes['aria-pressed'], 'true');
		await button(root, '保存').onclick();
		assert.deepEqual(requests, [[item.client.mac, '', key]]);
		item.client.icon = key === 'auto' ? undefined : key;
		drawer.close(); drawer.open(item); byClass(root, 'mf-dr-edit-btn').onclick();
		assert.equal(choice.attributes['aria-pressed'], 'true', key);
	}
});
