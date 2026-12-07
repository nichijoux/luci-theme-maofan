import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-app-maofan/', import.meta.url);
const resources = new URL('htdocs/luci-static/resources/maofan/', base);
const modules = Object.fromEntries(readdirSync(resources).filter(name => name.endsWith('.js'))
	.map(name => [name.slice(0, -3), readFileSync(new URL(name, resources), 'utf8')]));
const cssBase = new URL('src/dashboard/', base);
const css = readdirSync(cssBase).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL(name, cssBase), 'utf8')).join('\n');

function fixture() {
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
function svgPath(box) { return box.querySelector('path')?.getAttribute('d'); }
function waitImages(boxes) {
	return Promise.all(boxes.map(box => {
		const img = box.querySelector('img');
		if (!img || img.complete) return Promise.resolve();
		return new Promise(resolve => { img.addEventListener('load', resolve); img.addEventListener('error', resolve); });
	}));
}
(async () => {
	const dom = load('dom'), icons = load('icons'), controls = load('dashboard_controls').create();
	const ui = Object.fromEntries(['tableBody', 'colAccessTh', 'colDownTh', 'colUpTh', 'colLastSeenTh', 'toggleMoreBtn'].map(key => [key, dom.el('div')]));
	const root = document.getElementById('root');
	root.appendChild(ui.tableBody);
	const item = { client: { mac: 'aa:bb:cc:00:00:01', name: 'smart-camera', state: 'REACHABLE',
		oui_icon: '/luci-static/resources/oui/acme.svg', oui_vendor: 'Acme' }, ouiIcons: true, history: [] };
	const rows = new Map();
	const table = load('dashboard_devices').create(ui, rows, () => {});
	const drawer = load('drawer').createDeviceDrawer(root, {}, { ...controls, icon: icons.icon }, {});
	drawer.open(item);
	const update = () => {
		table.update([item], false, 1000, false, { showAllDevices: true, trafficPeriodMode: 'today' });
		drawer.sync([item]);
	};
	update();
	const boxes = [rows.get(item.client.mac).devIcoBox, root.querySelector('.mf-dr-big-ico')];
	await waitImages(boxes);
	for (const box of boxes) {
		check(box.querySelector('img')?.naturalWidth > 0, 'local SVG must load');
		check((box.getAttribute('data-mf-tooltip') || '').includes('Acme'), 'brand hint should use current metadata');
		check(!box.hasAttribute('title'), 'brand hint must not leave duplicate native title');
	}
	check(getComputedStyle(boxes[0].firstChild).width === '22px', 'table Logo size');
	check(getComputedStyle(boxes[1].firstChild).width === '38px', 'drawer Logo size');
	check(root.querySelectorAll('.mf-icon-opt').length === 16, 'all sixteen choices should render');
	root.querySelector('.mf-dr-edit-btn').click();
	const grid = root.querySelector('.mf-icon-picker');
	check(getComputedStyle(grid).gridTemplateColumns.split(' ').length === 4, 'picker needs four columns');
	check(grid.scrollWidth <= grid.clientWidth, 'picker must fit drawer width');
	for (const file of ['missing.svg', 'corrupt.png']) {
		item.client.oui_icon = '/luci-static/resources/oui/' + file; update();
		await waitImages(boxes);
		for (const box of boxes) {
			check(!box.querySelector('img'), file + ' should trigger native onerror fallback');
			check(svgPath(box) === icons.icon('camera').querySelector('path').getAttribute('d'), 'name fallback should be camera');
			check(!box.hasAttribute('data-mf-tooltip') && !box.hasAttribute('title'), 'failed Logo must clear brand hint');
		}
		update(); update();
	}
	item.client.oui_icon = '/luci-static/resources/oui/acme.svg?injected=1'; update();
	for (const box of boxes) check(!box.querySelector('img'), 'query parameters must be rejected before requesting');
	item.client.oui_icon = '/luci-static/resources/oui/acme.svg';
	item.client.icon = 'desktop';
	item.client.access = 'Wi-Fi · 5 GHz'; update();
	for (const box of boxes) {
		check(svgPath(box) === icons.icon('desktop').querySelector('path').getAttribute('d'), 'manual must beat Logo');
		check(box.getAttribute('data-mf-icon') === 'desktop', 'built-in icon sets category color key');
		check(getComputedStyle(box).color === 'rgb(2, 132, 199)', 'desktop icon uses light-mode color');
		const accent = box.querySelector('.mf-ic-accent');
		const led = box.querySelector('.mf-ic-led');
		check(accent && led && getComputedStyle(accent).fill !== getComputedStyle(led).fill, 'built-in device SVG renders multiple distinct layer colors');
	}
	const accessWrap = rows.get(item.client.mac).accessIcoWrap;
	check(accessWrap.getAttribute('data-mf-access') === 'wifi-5g', '5 GHz access sets wifi-5g tone');
	check(getComputedStyle(accessWrap).color === 'rgb(2, 132, 199)', '5 GHz access icon uses semantic sky color');
	document.documentElement.setAttribute('data-darkmode', 'true');
	check(getComputedStyle(boxes[0]).color === 'rgb(56, 189, 248)', 'desktop icon adapts to dark-mode color');
	check(getComputedStyle(accessWrap).color === 'rgb(56, 189, 248)', '5 GHz access icon adapts to dark-mode color');
	document.documentElement.removeAttribute('data-darkmode');
	check(root.querySelector('.mf-icon-opt[data-mf-icon="nas"] .mf-icon-opt-svg')
		&& getComputedStyle(root.querySelector('.mf-icon-opt[data-mf-icon="nas"] .mf-icon-opt-svg')).color === 'rgb(5, 150, 105)',
		'picker icon renders in category color');
	delete item.client.icon; item.ouiIcons = false; update();
	for (const box of boxes) {
		check(!box.querySelector('img'), 'off must immediately use built-in SVG');
		check(box.getAttribute('data-mf-icon') === 'camera', 'name fallback sets camera color key');
	}
	item.ouiIcons = true; delete item.client.oui_vendor; update(); await waitImages(boxes);
	for (const box of boxes) {
		check(box.querySelector('img')?.naturalWidth > 0 && !box.hasAttribute('data-mf-tooltip') && !box.hasAttribute('title'), 're-enable must use new metadata');
		check(!box.hasAttribute('data-mf-icon'), 'OUI brand logo clears category tint');
	}

	// Verify smooth expand/collapse animation for >6 online clients
	const listWrap = dom.el('div', 'mf-table-wrap');
	const listTbl = dom.el('table', 'mf-table');
	const listBody = dom.el('tbody');
	listTbl.appendChild(listBody);
	listWrap.appendChild(listTbl);
	const listCard = dom.el('section', 'mf-card mf-devices-card');
	const listBtn = dom.el('button', 'mf-more-btn');
	listCard.appendChild(listWrap);
	listCard.appendChild(listBtn);
	root.appendChild(listCard);
	const listUi = {
		devicesCard: listCard, tableWrap: listWrap, tableBody: listBody, toggleMoreBtn: listBtn,
		colAccessTh: dom.el('th'), colDownTh: dom.el('th'), colUpTh: dom.el('th'), colLastSeenTh: dom.el('th')
	};
	const many = Array.from({ length: 10 }, (_, idx) => ({
		client: { mac: 'aa:bb:cc:00:01:' + String(idx).padStart(2, '0'), name: 'iPhone-' + idx, ip: '192.168.1.' + (10 + idx) },
		ouiIcons: false, history: []
	}));
	const manyRows = new Map();
	const manyTable = load('dashboard_devices').create(listUi, manyRows, () => {});
	manyTable.update(many, false, 1000, false, { showAllDevices: false, trafficPeriodMode: 'today', animateToggle: false });
	check(listBody.children.length === 6, 'collapsed starts with 6 rows');
	check(listBtn.getAttribute('aria-expanded') === 'false', 'collapsed button aria-expanded is false');
	const collapsedH = listWrap.getBoundingClientRect().height;

	manyTable.update(many, false, 1000, false, { showAllDevices: true, trafficPeriodMode: 'today', animateToggle: true });
	check(listBody.children.length === 10, 'expand mounts all 10 rows');
	check(listBtn.getAttribute('aria-expanded') === 'true', 'expanded button aria-expanded is true');
	check(listWrap.classList.contains('is-animating'), 'expand runs height animation');
	check(listWrap.getAnimations().length > 0, 'expand starts Web Animation on tableWrap');
	listWrap.getAnimations().forEach(a => a.finish());
	await Promise.all(listWrap.getAnimations().map(a => a.finished.catch(() => {})));
	await Promise.resolve();
	check(!listWrap.classList.contains('is-animating'), 'expand clears animating class on finish');
	const expandedH = listWrap.getBoundingClientRect().height;
	check(expandedH > collapsedH, 'expanded tableWrap height exceeds collapsed height');

	manyTable.update(many, false, 1000, false, { showAllDevices: false, trafficPeriodMode: 'today', animateToggle: true });
	check(listWrap.classList.contains('is-animating'), 'collapse runs height animation');
	check(listWrap.getAnimations().length > 0, 'collapse starts Web Animation on tableWrap');
	check(listBody.children.length === 10, 'collapse keeps extra rows visible while fading out');
	listWrap.getAnimations().forEach(a => a.finish());
	await Promise.all(listWrap.getAnimations().map(a => a.finished.catch(() => {})));
	await Promise.resolve();
	check(!listWrap.classList.contains('is-animating'), 'collapse clears animating class on finish');
	check(listBody.children.length === 6 && manyRows.size === 6, 'collapse prunes extra rows after animation');
	check(Math.abs(listWrap.getBoundingClientRect().height - collapsedH) <= 1, 'collapse returns to collapsed height');

	// Rapid reversal: expand -> start collapse -> immediately re-expand before collapse completes
	manyTable.update(many, false, 1000, false, { showAllDevices: true, trafficPeriodMode: 'today', animateToggle: true });
	manyTable.update(many, false, 1000, false, { showAllDevices: false, trafficPeriodMode: 'today', animateToggle: true });
	manyTable.update(many, false, 1000, false, { showAllDevices: true, trafficPeriodMode: 'today', animateToggle: true });
	listWrap.getAnimations().forEach(a => a.finish());
	await Promise.all(listWrap.getAnimations().map(a => a.finished.catch(() => {})));
	await Promise.resolve();
	check(!listWrap.classList.contains('is-animating') && listBody.children.length === 10 && manyRows.size === 10, 'rapid reversal settles cleanly on expanded state');

	document.getElementById('result').textContent = JSON.stringify({ ok: true });
})().catch(error => { document.getElementById('result').textContent = JSON.stringify({ error: error.stack }); });
`;
}

test('Chrome renders device Logos and picker, handles real HTTP/decode failures and blocks unsafe requests',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native device image/layout tests', timeout: 30000 }, async t => {
		const directory = mkdtempSync(join(tmpdir(), 'maofan-device-browser-'));
		const requests = [];
		const script = fixture();
		const server = createServer((req, res) => {
			requests.push(req.url);
			if (req.url === '/') {
				res.setHeader('Content-Type', 'text/html; charset=utf-8');
				res.end('<!doctype html><meta charset="utf-8"><style>' + css + '</style><div id="root" class="mf-dashboard"></div><pre id="result">pending</pre><script src="/fixture.js"></script>');
			} else if (req.url === '/fixture.js') {
				res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.end(script);
			} else if (req.url === '/luci-static/resources/oui/acme.svg') {
				res.setHeader('Content-Type', 'image/svg+xml');
				res.end('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10"/></svg>');
			} else if (req.url === '/luci-static/resources/oui/corrupt.png') {
				res.setHeader('Content-Type', 'image/png'); res.end('not a PNG');
			} else { res.writeHead(404); res.end(); }
		});
		server.listen(0, '127.0.0.1'); await once(server, 'listening');
		t.after(() => { server.close(); server.closeAllConnections(); });
		const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
			'--disable-background-networking', '--window-size=500,900', '--virtual-time-budget=8000', '--dump-dom',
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
		assert.equal(requests.some(path => path.includes('injected=')), false);
		for (const name of ['missing.svg', 'corrupt.png']) {
			const count = requests.filter(path => path === '/luci-static/resources/oui/' + name).length;
			assert.ok(count >= 1 && count <= 2, name + ' should not be requested again on unchanged polls');
		}
	});
