import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const base = new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/', import.meta.url);
const source = name => readFileSync(new URL(name + '.js', base), 'utf8');
const baseclass = { extend: value => value };
const format = new Function('baseclass', source('format'))(baseclass);

const cases = {
	desktop: ['DESKTOP-4H2S', 'Office-PC', 'iMac', 'Mac-mini', 'Mac Studio', 'ThinkCentre', '台式机'],
	laptop: ['MacBook-Pro', 'ThinkPad-X1', 'MateBook', 'laptop-bedroom', 'ZenBook', '笔记本'],
	appliance: ['Midea-AC', 'gree-aircon', 'Haier-fridge', 'washer', 'mi-aircondition', '客厅空调'],
	camera: ['smart-camera', 'mijia-ipcam', 'IPC-001', 'Hikvision', 'Dahua', 'Reolink', '萤石摄像头'],
	printer: ['HP-LaserJet', 'OfficeJet', 'Epson', 'Canon', 'Brother', 'Pantum', '打印机'],
	docker: ['docker-server', 'container-01', 'Proxmox', 'VMware', 'qemu', 'lxc-100', 'vm-101', '虚拟机'],
	router: ['OpenWrt', 'iStoreOS', 'ImmortalWrt', 'TP-Link-switch', 'MikroTik', 'Ubiquiti', 'AP-01', 'EAP225', 'ASUS-RT-AC68U', 'TP-Link-Archer', '路由器'],
	iot: ['Aqara', 'Tuya-plug', 'ESP32', 'sensor', '智能插座', 'Xiaomi-smart-plug', 'smart-device'],
	phone: ['iPhone', 'Redmi', 'Xiaomi-13', 'Huawei-P50', 'OnePlus', 'Pixel-8', 'Galaxy-S24', 'smartphone', '智能手机'],
	tablet: ['iPad', 'MiPad', 'MatePad', 'tablet-01'],
	tv: ['AppleTV', 'MiTV', 'Bravia', 'livingroom-tv', '电视'],
	nas: ['Synology', 'QNAP', 'fnOS', 'DS920', 'TrueNAS'],
	speaker: ['HomePod', 'Sonos', 'Echo-Dot', 'XiaoAI', '音箱'],
	game: ['PS5', 'Xbox', 'Nintendo-switch', 'SteamDeck', 'Steam-Deck'],
	devices: ['unknown', 'my-host', 'LG', 'Sony-headphones', 'RaspberryPi', 'winch', 'respect', 'bookcase']
};

test('device names classify specific models before generic brand and IoT terms', () => {
	for (const [key, names] of Object.entries(cases)) {
		for (const name of names) assert.equal(format.guessDeviceIcon(name), key, name);
	}
	for (const [name, vendor, key] of [
		['unknown', 'Hikvision Digital Technology', 'camera'],
		['unknown', 'Seiko Epson Corporation', 'printer'],
		['unknown', 'Midea Group', 'appliance'],
		['unknown', 'TP-Link Technologies', 'router'],
		['unknown', 'Synology Incorporated', 'nas'],
		['Office-PC', 'Xiaomi', 'desktop'],
		['MacBook', 'Apple', 'laptop'],
		['camera-01', 'Tuya Smart', 'camera'],
		['HP-LaserJet', 'Hewlett-Packard', 'printer'],
		['printer', 'Huawei', 'printer']
	]) assert.equal(format.guessDeviceIcon(name, vendor), key, name + ' / ' + vendor);
	assert.equal(format.guessDeviceIcon(null, null), 'devices');
});

test('all sixteen picker choices have distinct 24 by 24 paths and backend save keys', () => {
	const svgNode = (tag, attributes) => ({ tag, attributes, children: [], appendChild(child) { this.children.push(child); } });
	const icons = new Function('baseclass', 'dom', 'format', source('icons'))(baseclass, { svgNode }, format);
	const choices = [...source('drawer').matchAll(/\{ key: '([^']+)', label: '([^']+)' \}/g)];
	assert.equal(choices.length, 16);
	assert.equal(new Set(choices.map(c => c[1])).size, 16);
	const allowed = readFileSync(new URL('../packages/maofan-data/root/usr/share/maofan/device_save.lua', import.meta.url), 'utf8');
	const paths = new Set();
	for (const [, key] of choices) {
		const svg = icons.icon(key === 'auto' ? 'sparkles' : key);
		assert.equal(svg.attributes.viewBox, '0 0 24 24');
		const path = svg.children[0].attributes.d;
		assert.notEqual(path, icons.icon('info').children[0].attributes.d, key);
		assert.equal(paths.has(path), false, key);
		paths.add(path);
		assert.match(allowed, new RegExp('\\b' + key + ' = true'), key);
	}
	const css = readFileSync(new URL('../packages/luci-app-maofan/src/dashboard/04-device-drawer.css', import.meta.url), 'utf8');
	assert.match(css, /\.mf-icon-picker\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/);
	assert.doesNotMatch(css, /repeat\(5, minmax\(0, 1fr\)\)/);
});

test('OUI setting is declared by the RPC schema and forwarded by the LuCI adapter', async () => {
	const overview = readFileSync(new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/view/maofan/overview.js', import.meta.url), 'utf8');
	const calls = [], declarations = [];
	const rpc = { declare(spec) {
		declarations.push(spec);
		return (...args) => { calls.push({ method: spec.method, args }); return Promise.resolve({ ok: true }); };
	} };
	let api;
	const view = new Function('view', 'rpc', 'ui', 'dashboard', 'E', overview)(
		{ extend: value => value }, rpc, {}, { mount: (_, value) => { api = value; } }, () => ({})
	);
	view.render(null);
	const params = declarations.find(spec => spec.method === 'settings_save').params;
	assert.ok(params.includes('oui_icons'));
	for (const enabled of [true, false]) {
		await api.settingsSave({ oui_icons: enabled });
		assert.equal(calls.at(-1).args[params.indexOf('oui_icons')], enabled);
	}
	const schema = readFileSync(new URL('../packages/maofan-data/root/usr/libexec/rpcd/maofan', import.meta.url), 'utf8');
	const methods = JSON.parse(schema.match(/list\) echo '([^']+)'/)[1]);
	assert.equal(methods.settings_save.oui_icons, true);
});
