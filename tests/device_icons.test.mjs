import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const base = new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/', import.meta.url);
const source = name => readFileSync(new URL(name + '.js', base), 'utf8');
const baseclass = { extend: value => value };
const format = new Function('baseclass', source('format'))(baseclass);

const cases = {
	desktop: ['DESKTOP-4H2S', 'Office-PC', 'iMac', 'Mac-mini', 'Mac Studio', 'ThinkCentre', '台式机', 'Xiaomi-desktop'],
	laptop: ['MacBook-Pro', 'ThinkPad-X1', 'MateBook', 'laptop-bedroom', 'ZenBook', '笔记本'],
	appliance: ['Midea-AC', 'gree-aircon', 'Haier-fridge', 'washer', 'mi-aircondition', '客厅空调', 'Xiaomi-smart-aircon'],
	camera: ['smart-camera', 'mijia-ipcam', 'IPC-001', 'Hikvision', 'Dahua', 'Reolink', '萤石摄像头'],
	printer: ['HP-LaserJet', 'OfficeJet', 'Epson', 'Canon', 'Brother', 'Pantum', '打印机', 'Huawei-smart-printer'],
	docker: ['docker-server', 'container-01', 'Proxmox', 'VMware', 'qemu', 'lxc-100', 'vm-101', '虚拟机'],
	router: ['OpenWrt', 'iStoreOS', 'ImmortalWrt', 'TP-Link-switch', 'MikroTik', 'Ubiquiti', 'AP-01', 'EAP225', 'ASUS-RT-AC68U', '路由器'],
	iot: ['Aqara', 'Tuya-plug', 'ESP32', 'sensor', '智能插座', 'Xiaomi-smart-plug', 'smart-device'],
	phone: ['iPhone', 'Redmi', 'Xiaomi-13', 'Huawei-P50', 'OnePlus', 'Pixel-8', 'Galaxy-S24', 'smartphone', '智能手机'],
	tablet: ['iPad', 'MiPad', 'MatePad', 'tablet-01'],
	tv: ['AppleTV', 'MiTV', 'Bravia', 'livingroom-tv', '电视'],
	nas: ['Synology', 'QNAP', 'fnOS', 'DS920', 'TrueNAS'],
	speaker: ['HomePod', 'Sonos', 'Echo-Dot', 'XiaoAI', '音箱'],
	game: ['PS5', 'Xbox', 'Nintendo-switch', 'SteamDeck', 'Steam-Deck'],
	devices: ['unknown', 'my-host', 'LG', 'Sony-headphones', 'RaspberryPi', 'winch', 'respect', 'bookcase', null]
};

for (const [key, names] of Object.entries(cases)) {
	test(`device names infer ${key} with specific types before generic brands`, () => {
		for (const name of names) assert.equal(format.guessDeviceIcon(name), key, String(name));
	});
}

for (const [name, key] of [
	['Haier-TV', 'tv'],
	['Haier-Smart-TV', 'tv'],
	['Panasonic-TV', 'tv'],
	['haier-desktop', 'desktop']
]) {
	test(`explicit ${key} overrides brand or loose substring in ${name}`, () => {
		assert.equal(format.guessDeviceIcon(name), key);
	});
}

test('explicit device types beat appliance brands and embedded nas substrings', () => {
	for (const brand of ['Haier', 'Midea', 'Gree', 'Daikin', 'Panasonic']) {
		for (const [type, key] of [
			['smart-tv', 'tv'], ['desktop', 'desktop'], ['laptop', 'laptop'],
			['tablet', 'tablet'], ['nas', 'nas'], ['router', 'router'],
			['speaker', 'speaker'], ['phone', 'phone'],
			['smart-camera', 'camera'], ['smart-printer', 'printer']
		]) {
			const name = brand + '-' + type;
			assert.equal(format.guessDeviceIcon(name), key, name);
		}
	}
	for (const name of ['Panasonic', 'Panasonic-unknown'])
		assert.equal(format.guessDeviceIcon(name), 'devices', name);
	for (const name of ['NAS', 'office-nas', 'nas01', 'Synology', 'QNAP', 'fnOS', 'TrueNAS', 'Unraid'])
		assert.equal(format.guessDeviceIcon(name), 'nas', name);
	for (const name of ['Haier', 'Midea', 'Gree', 'Daikin', 'Haier-smart-device'])
		assert.equal(format.guessDeviceIcon(name), 'appliance', name);
});

test('sixteen picker choices have distinct SVG paths and backend save keys', () => {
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
		assert.match(svg.attributes.class, /\bmf-ico-layered\b/, key);
		assert.ok(svg.children.length >= 3, `${key} should render multi-color SVG layers`);
		const path = svg.children[0].attributes.d;
		assert.notEqual(path, icons.icon('info').children[0].attributes.d, key);
		assert.equal(paths.has(path), false, key);
		paths.add(path);
		assert.match(allowed, new RegExp('\\b' + key + ' = true'), key);
	}
	const css = readFileSync(new URL('../packages/luci-app-maofan/src/dashboard/04-device-drawer.css', import.meta.url), 'utf8');
	assert.match(css, /\.mf-icon-picker\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/);
	assert.doesNotMatch(css, /repeat\(5, minmax\(0, 1fr\)\)/);
	const devCss = readFileSync(new URL('../packages/luci-app-maofan/src/dashboard/02-devices-and-hardware.css', import.meta.url), 'utf8');
	for (const [, key] of choices) {
		assert.match(devCss, new RegExp(`\\.mf-dashboard \\[data-mf-icon="${key}"\\][^\\n]*--mf-ic-1:`), `light multi-color token for ${key}`);
		assert.match(devCss, new RegExp(`html\\[data-darkmode="true"\\] \\.mf-dashboard \\[data-mf-icon="${key}"\\][^\\n]*--mf-ic-1:`), `dark multi-color token for ${key}`);
	}
	for (const accessKey of ['wifi-6g', 'wifi-5g', 'wifi-2g', 'wifi', 'wired', 'history']) {
		assert.match(devCss, new RegExp(`\\.mf-dashboard \\[data-mf-access="${accessKey}"\\]`), `light access color token for ${accessKey}`);
		assert.match(devCss, new RegExp(`html\\[data-darkmode="true"\\] \\.mf-dashboard \\[data-mf-access="${accessKey}"\\]`), `dark access color token for ${accessKey}`);
	}
});

test('RPC schema forwards the OUI setting and every manual device category', async () => {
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
	for (const key of ['auto', ...Object.keys(cases)]) {
		await api.deviceSave('aa:bb:cc:00:00:01', 'Test', key);
		assert.deepEqual(calls.at(-1), { method: 'device_save', args: ['aa:bb:cc:00:00:01', 'Test', key] });
	}
	const schema = readFileSync(new URL('../packages/maofan-data/root/usr/libexec/rpcd/maofan', import.meta.url), 'utf8');
	const methods = JSON.parse(schema.match(/list\) echo '([^']+)'/)[1]);
	assert.equal(methods.settings_save.oui_icons, true);
	assert.equal(methods.device_save.icon, '');
});
