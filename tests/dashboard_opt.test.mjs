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

function runtime() {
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
	const frames = new Map(), timers = new Map(), observers = [];
	let nextId = 0;
	const navigator = {};
	const env = {
		document, window, navigator, L: { resource: () => '/resources' },
		MutationObserver: class {
			constructor(callback) { this.callback = callback; observers.push(this); }
			observe(target, options) { this.target = target; this.options = options; }
			disconnect() { this.target = null; }
		},
		requestAnimationFrame: fn => { frames.set(++nextId, fn); return nextId; },
		cancelAnimationFrame: id => frames.delete(id),
		setTimeout: (fn, delay) => { timers.set(++nextId, { fn, delay }); return nextId; },
		clearTimeout: id => timers.delete(id),
		baseclass: { extend: value => value }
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
		load, document, window, navigator, frames, timers, observers,
		flushFrames() { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(fn => fn()); },
		tick() {
			const timer = [...timers].find(([, value]) => value.delay === 3000);
			assert.ok(timer, 'dashboard should schedule its next refresh');
			timers.delete(timer[0]); return timer[1].fn();
		}
	};
}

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

test('list and drawer share OUI priority, reuse images and fall back immediately on errors', () => {
	const rt = runtime(), dom = rt.load('dom'), icons = rt.load('icons');
	const root = new Element('div'), rows = new Map();
	const ui = Object.fromEntries(['tableBody', 'colAccessTh', 'colDownTh', 'colUpTh', 'colLastSeenTh', 'toggleMoreBtn'].map(key => [key, dom.el('div')]));
	const table = rt.load('dashboard_devices').create(ui, rows, () => {});
	const drawer = rt.load('drawer').createDeviceDrawer(root, {}, helpers(rt), {});
	const item = device();
	Object.assign(item.client, { name: 'smart-camera', icon: 'auto', oui_icon: '/luci-static/resources/oui/Camera.svg', oui_vendor: 'Camera Brand' });
	function update() {
		table.update([item], false, 1000, true, { showAllDevices: true });
		drawer.sync([item]);
	}
	table.update([item], false, 1000, true, { showAllDevices: true });
	drawer.open(item);
	const small = rows.get(item.client.mac).devIcoBox, big = byClass(root, 'mf-dr-big-ico');
	for (const box of [small, big]) {
		assert.equal(box.firstChild.tag, 'img');
		assert.equal(box.firstChild.src, item.client.oui_icon);
		assert.equal(box.classList.contains('has-oui-logo'), true);
	}
	assert.equal(nodes(root).find(n => n.textContent === '设备厂商').parentNode.children[1].textContent, 'Camera Brand');
	const image = small.firstChild, largeImage = big.firstChild;
	update();
	assert.equal(small.firstChild, image); assert.equal(big.firstChild, largeImage);
	item.client.icon = 'desktop'; update();
	for (const box of [small, big]) {
		assert.equal(box.firstChild.tag, 'svg');
		assert.equal(box.firstChild.firstChild.attributes.d, icons.icon('desktop').firstChild.attributes.d);
		assert.equal(box.classList.contains('has-oui-logo'), false);
	}
	// A late error from a replaced image must leave the manual icon intact.
	image.onerror(); assert.equal(small.firstChild.firstChild.attributes.d, icons.icon('desktop').firstChild.attributes.d);
	item.client.icon = 'auto'; item.client.oui_icon = '/luci-static/resources/oui/Another.png'; update();
	for (const box of [small, big]) {
		box.firstChild.onerror();
		assert.equal(box.firstChild.tag, 'svg');
		assert.equal(box.firstChild.firstChild.attributes.d, icons.icon('camera').firstChild.attributes.d);
		assert.equal(box.classList.contains('has-oui-logo'), false);
	}
	const fallback = small.firstChild;
	update(); assert.equal(small.firstChild, fallback);
	item.client.oui_icon = '/luci-static/resources/oui/Working.svg'; update();
	assert.equal(small.firstChild.tag, 'img');
	item.ouiIcons = false; update();
	assert.equal(small.firstChild.tag, 'svg'); assert.equal(big.firstChild.tag, 'svg');
	item.ouiIcons = true; update();
	assert.equal(small.firstChild.tag, 'img'); assert.equal(big.firstChild.tag, 'img');
	item.client.oui_icon = null; item.client.oui_vendor = null; update();
	assert.equal(big.firstChild.tag, 'svg');
	assert.equal(nodes(root).find(n => n.textContent === '设备厂商').parentNode.style.display, 'none');
	drawer.close();
});

test('saving the OUI switch updates dashboard rows and an open drawer immediately', async () => {
	const rt = runtime(), root = new Element('div'), data = snapshot();
	data.settings = { oui_icons: false, oui_available: true };
	Object.assign(data.clients[0], { icon: 'auto', oui_icon: '/luci-static/resources/oui/Brand.svg' });
	root.isConnected = true;
	rt.document.body.appendChild(root);
	const stop = rt.load('dashboard').mount(root, {
		snapshot: async () => data,
		settingsSave: async options => ({ ok: true, settings: options })
	});
	await settle();
	const small = byClass(root, 'mf-dev-ico-box');
	nodes(root).find(n => n.tag === 'tr' && n.onclick).onclick();
	const big = byClass(root, 'mf-dr-big-ico');
	assert.equal(small.firstChild.tag, 'svg'); assert.equal(big.firstChild.tag, 'svg');
	for (const enabled of [true, false]) {
		rt.window.dispatch('maofan-open-settings');
		const row = nodes(root).find(n => n.tag === 'label' && n.children.some(child => child.textContent === '优先显示系统 OUI 品牌图标'));
		row.firstChild.checked = enabled;
		await nodes(root).find(n => n.tag === 'button' && n.textContent === '保存并应用' && typeof n.onclick === 'function').onclick();
		assert.equal(small.firstChild.tag, enabled ? 'img' : 'svg');
		assert.equal(big.firstChild.tag, enabled ? 'img' : 'svg');
	}
	stop();
});

test('brand renderer rejects unsafe URLs before creating an image', () => {
	const rt = runtime(), icons = rt.load('icons');
	for (const url of [
		'https://example.test/logo.svg', 'javascript:alert(1)', 'data:image/svg+xml,hello',
		'//example.test/logo.png', '/luci-static/resources/oui/../evil.svg',
		'/luci-static/resources/oui/%2e%2e/evil.svg', '/luci-static/resources/oui/a.svg?x=1',
		'/luci-static/resources/oui/a.svg#id', '/luci-static/resources/oui/a\\\\b.svg',
		'/luci-static/resources/oui/evil\".svg', '/luci-static/resources/oui//a.svg',
		'/luci-static/resources/oui/a.html'
	]) {
		const box = new Element('span');
		icons.renderDeviceIcon(box, { name: 'printer', oui_icon: url }, true, 'test-icon');
		assert.equal(box.firstChild.tag, 'svg', url);
	}
	const box = new Element('span');
	icons.renderDeviceIcon(box, { name: 'printer', oui_icon: '/luci-static/resources/oui/brands/HP_Logo-2.PNG' }, true, 'test-icon');
	assert.equal(box.firstChild.tag, 'img');
});

test('drawer saves every new manual icon key and router through the picker', async () => {
	const rt = runtime(), root = new Element('div'), saved = [];
	const drawer = rt.load('drawer').createDeviceDrawer(root, {
		deviceSave: async (...args) => { saved.push(args); return { ok: true }; }
	}, helpers(rt), {});
	drawer.open(device());
	const picker = byClass(root, 'mf-icon-picker');
	assert.equal(picker.children.length, 16);
	for (const [key, label] of Object.entries({ desktop: '台式机', appliance: '白电家电', camera: '摄像头', printer: '打印机', docker: '容器/虚机', router: '路由/AP' })) {
		byClass(root, 'mf-dr-edit-btn').onclick();
		const choice = picker.children.find(n => n.children.some(child => child.textContent === label));
		choice.onclick();
		assert.equal(choice.attributes['aria-pressed'], 'true');
		await button(root, '保存').onclick();
		assert.equal(saved.at(-1)[2], key);
	}
	drawer.close();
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

test('traffic charts preserve missing samples and the other direction at each timestamp', () => {
	const rt = runtime(), container = new Element('div');
	const chart = rt.load('charts').createTrafficChart(container);
	const data = [
		{ time: 1000, rx: 100, tx: 100 },
		{ time: 1003, rx: null, tx: 500 },
		{ time: 1006, rx: 300, tx: 200 }
	];
	const paths = direction => container.firstChild.children[3].children
		.filter(n => n.attributes.stroke === `var(--mf-${direction})`)
		.map(n => n.attributes.d);
	chart.update(data, 300);
	assert.equal(paths('down').length, 2, 'missing download data breaks its line');
	assert.ok(paths('down').every(d => !d.includes('L')));
	assert.equal((paths('up')[0].match(/L/g) || []).length, 2, 'valid upload sample is retained');

	chart.update(data.map(p => ({ time: p.time, rx: p.tx, tx: p.rx })), 300);
	assert.equal(paths('up').length, 2, 'missing upload data breaks its line');
	assert.equal((paths('down')[0].match(/L/g) || []).length, 2);

	chart.update(data.map((p, i) => i === 1 ? { ...p, tx: null } : p), 300);
	assert.equal(paths('down').length, 2);
	assert.equal(paths('up').length, 2, 'a missing sample breaks both lines');
	chart.destroy();
});

test('device sparklines scale fractional rates and keep zero data finite', () => {
	const charts = runtime().load('charts');
	assert.equal(charts.createSparkline([0.1, 0.5, 0.2], 'red').firstChild.attributes.d,
		'M2.0,12.1L30.0,2.5L58.0,9.7');
	assert.equal(charts.createSparkline([0, 0], 'red').firstChild.attributes.d,
		'M2.0,14.5L58.0,14.5');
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
	const upItem = device('22:33:44:55:66:77');
	upItem.client.name = 'iPhone-15';
	upItem.client.name_source = 'ptr';
	drawer.open(upItem);
	const srcRow = nodes(root).find(n => n.className === 'mf-dr-kv' &&
		n.children.some(c => c.textContent === '名称来源'));
	assert.ok(srcRow);
	assert.equal(srcRow.style.display, '');
	assert.equal(srcRow.children[1].textContent, '上游 DHCP / DNS (PTR)');
	drawer.close();
});

test('dashboard mounts all LuCI modules, reuses CSS and stops pending refreshes after cleanup', async () => {
	const rt = runtime(), dashboard = rt.load('dashboard');
	const host = new Element('main'); host.isConnected = true;
	rt.document.body.appendChild(host);
	const root = new Element('div'); root.isConnected = true;
	host.appendChild(root);
	const stop = dashboard.mount(root, { snapshot: async () => snapshot() });
	const observer = rt.observers[0];
	observer.callback();
	assert.equal(observer.target, host);
	assert.deepEqual(observer.options, { childList: true });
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

test('dashboard renders a bounded top-client view and sorts all rows only after expansion', async () => {
	const rt = runtime(), dashboard = rt.load('dashboard');
	const data = snapshot(1000);
	data.clients = Array.from({ length: 30 }, (_, i) => ({
		mac: 'aa:bb:cc:dd:ee:' + String(i).padStart(2, '0'),
		name: 'Client ' + i,
		ip: '192.168.1.' + (i + 2),
		state: 'REACHABLE'
	}));
	data.accounting.rates = {};
	data.offline_clients = [];
	const root = new Element('div'); root.isConnected = true;
	rt.document.body.appendChild(root);
	const stop = dashboard.mount(root, { snapshot: async () => data });
	await settle();
	assert.equal(nodes(root).filter(n => n.classList.contains('mf-dev-name')).length, 6);
	const more = byClass(root, 'mf-more-btn');
	assert.match(more.textContent, /共 30 台/);
	more.onclick();
	assert.equal(nodes(root).filter(n => n.classList.contains('mf-dev-name')).length, 30);
	stop();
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
