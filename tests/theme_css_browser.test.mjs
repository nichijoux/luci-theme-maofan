import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-theme-maofan/', import.meta.url);
const source = path => readFileSync(new URL(path, base), 'utf8');
const cascade = readdirSync(new URL('src/cascade/', base)).filter(name => name.endsWith('.css')).sort()
	.map(name => source(`src/cascade/${name}`)).join('\n');
const css = (source('htdocs/luci-static/maofan/bootstrap.css') + (process.env.MAOFAN_TEST_CASCADE
	? readFileSync(process.env.MAOFAN_TEST_CASCADE, 'utf8') : cascade)).replace(/@import[^;]+;/g, '');

async function connect(t) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-css-browser-'));
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run',
		'--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'],
	{ stdio: ['ignore', 'ignore', 'pipe'] });
	t.after(async () => {
		if (child.exitCode === null && child.signalCode === null) {
			const exit = once(child, 'exit');
			child.kill();
			await exit;
		}
		await removeProfileDir(directory);
	});
	const endpoint = await new Promise((resolve, reject) => {
		let stderr = '';
		const timer = setTimeout(() => reject(new Error('Browser startup timed out')), 15000);
		child.once('error', error => { clearTimeout(timer); reject(error); });
		child.stderr.on('data', chunk => {
			stderr += chunk;
			const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
			if (match) { clearTimeout(timer); resolve(match[1]); }
		});
	});
	const targets = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/list`)).json();
	const ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
	await once(ws, 'open');
	t.after(() => ws.close());
	let sequence = 0;
	const pending = new Map();
	ws.addEventListener('message', event => {
		const message = JSON.parse(event.data);
		const request = pending.get(message.id);
		if (!request) return;
		pending.delete(message.id);
		if (message.error) request.reject(new Error(JSON.stringify(message.error)));
		else request.resolve(message.result);
	});
	const send = (method, params = {}) => new Promise((resolve, reject) => {
		const id = ++sequence;
		pending.set(id, { resolve, reject });
		ws.send(JSON.stringify({ id, method, params }));
	});
	const evaluate = async expression => {
		const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (result.exceptionDetails)
			throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
		return result.result.value;
	};
	return { send, evaluate };
}

async function mount(cdp, content, { page = 'admin-system-mounts', width = 1280, dark = false } = {}) {
	await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1400, deviceScaleFactor: 1, mobile: false });
	const html = `<!doctype html><html data-darkmode="${dark}"><head><meta charset="utf-8"><style>${css}</style></head>
		<body data-page="${page}"><header><ul id="topmenu"><li><a>主页</a></li><li><a>状态</a></li><li><a>系统</a></li>
		<li><a>服务</a><ul class="dropdown-menu"><li><a>UPnP</a></li><li><a>AdGuard Home</a></li></ul></li><li><a>网络</a></li></ul></header>
		<main id="maincontent" class="container"><div id="view">${content}</div></main></body></html>`;
	await cdp.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close();
		new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
}

const options = { skip: !browser && 'Set MAOFAN_TEST_BROWSER to run Chromium CSS layout checks', timeout: 60000 };

// Keep non-browser runs useful without duplicating implementation assertions.
test('theme cascade keeps the imported base first and the package override after shared tabs', () => {
	assert.match(cascade, /^@import url\("bootstrap.css"\);/);
	assert.ok(cascade.indexOf('/* Modern Pill Segmented Tabs') < cascade.indexOf('ul.cbi-tabmenu.mode'));
});

test('interface headers use soft theme colors while retaining firewall zone precedence', options, async t => {
	const cdp = await connect(t);
	for (const dark of [false, true]) {
		await mount(cdp, `<div class="network-status-table"><div class="ifacebox"><div class="ifacebox-head active">WAN</div>
			<div class="ifacebox-body">Connected</div></div></div>
			${['ok', 'danger', 'muted', 'custom'].map(zone => `<div class="ifacebox"><div class="ifacebox-head active"
			data-mf-zone="${zone}" style="background:#ff0000;color:#fff;--mf-zone-rgb:135,60,210">${zone}</div></div>`).join('')}`, { dark });
		assert.equal(await cdp.evaluate(`(() => {
			const head = document.querySelector('.ifacebox-head');
			const probe = document.createElement('span'); probe.style.cssText = 'background:var(--mf-info-bg);color:var(--mf-info-fg)';
			document.body.append(probe);
			const a = getComputedStyle(head), b = getComputedStyle(probe);
			const result = a.backgroundColor === b.backgroundColor && a.color === b.color; probe.remove(); return result;
		})()`), true, `soft info tokens in ${dark ? 'dark' : 'light'} mode`);
		assert.equal(await cdp.evaluate(`Array.from(document.querySelectorAll('[data-mf-zone]')).every(head =>
			getComputedStyle(head).backgroundColor !== 'rgb(255, 0, 0)' && getComputedStyle(head).color !== 'rgb(255, 255, 255)')`), true);
	}
});

function tabs(className, active) {
	return `<ul class="${className}">${['Available packages', 'Installed packages', 'Updates', 'Configure feeds', 'Advanced settings']
		.map((text, i) => `<li class="${i === 0 ? active : active === 'active' ? '' : 'cbi-tab-disabled'}"><a href="#tab-${i}">${text}</a></li>`).join('')}</ul>`;
}

test('wrapped inactive tabs retain boundaries, focus and order including both package pages', options, async t => {
	const cdp = await connect(t);
	for (const dark of [false, true]) {
		for (const page of ['admin-network-network', 'admin-system-opkg', 'admin-system-package-manager']) {
			for (const width of [1280, 800, 375, 320]) {
				await mount(cdp, `<div class="cbi-section" style="max-width:360px">${tabs('tabs', 'active')}${tabs('cbi-tabmenu', 'cbi-tab')}
					${tabs('cbi-tabmenu mode', 'cbi-tab')}</div>`, { page, dark, width });
				const result = await cdp.evaluate(`(() => {
					const lists = Array.from(document.querySelectorAll('#view ul'));
					return lists.map(list => ({
						rows: new Set(Array.from(list.children).map(li => li.getBoundingClientRect().top)).size,
						bounded: Array.from(list.children).every(li => {
							const s = getComputedStyle(li); return s.borderTopWidth === '1px' &&
							(li.matches('.active,.cbi-tab') || s.borderTopColor !== 'rgba(0, 0, 0, 0)');
						}),
						labels: Array.from(list.children).map(li => li.textContent)
					}));
				})()`);
				for (const list of result) {
					assert.equal(list.bounded, true, `${page}/${dark}/${width}: individual borders`);
					assert.deepEqual(list.labels, ['Available packages', 'Installed packages', 'Updates', 'Configure feeds', 'Advanced settings']);
				}
				if (width === 1280) assert.ok(result.every(list => list.rows > 1), 'desktop tabs actually wrap');
				if (page !== 'admin-network-network') assert.ok(result[2].rows > 1, 'package mode actually wraps on mobile too');
				await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
				await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
				assert.equal(await cdp.evaluate(`getComputedStyle(document.activeElement).outlineStyle`), 'solid', `${page}/${dark}/${width}: keyboard focus`);
				assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('#topmenu > li > a')).map(a => a.textContent)`),
					['主页', '状态', '系统', '服务', '网络']);
				assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('#topmenu .dropdown-menu a')).map(a => a.textContent)`),
					['UPnP', 'AdGuard Home']);
				assert.equal(await cdp.evaluate(`Array.from(document.querySelectorAll('#topmenu li')).every(li => getComputedStyle(li).order === '0')`), true);
			}
		}
	}
});

const progress = (id, percent = 45) => `<div id="${id}" class="cbi-progressbar" title="123.45 GiB / 987.65 GiB (12.50%) — available storage on external filesystem"
	data-mf-level="warn"><div style="width:${percent}%"></div></div>`;

function progressFixtures() {
	return `<div class="cbi-section">
		<div style="width:100%;max-width:148px;overflow:hidden">${progress('narrow')}</div>
		<div class="cbi-value"><label class="cbi-value-title">Storage</label><div class="cbi-value-field">${progress('form')}</div></div>
		<div class="table" data-mf-table="cards"><div class="tr"><div class="td" data-title="Used">${progress('div-card')}</div>
			<div class="td" data-title="Available">${progress('div-card-empty', 0)}</div></div></div>
		<table class="table" data-mf-table="cards"><tbody><tr><td class="td" data-title="Used">${progress('html-card', 100)}</td>
			<td class="td" data-title="Available">Disk</td></tr></tbody></table>
		<table class="table" data-mf-table="kv"><tbody><tr><td class="td">Memory</td><td class="td">${progress('kv')}</td></tr></tbody></table>
		<table class="table"><tbody><tr><td class="td">Storage</td><td class="td">${progress('scroll-table')}</td></tr></tbody></table>
		<div class="controls"><div><label>Disk space</label>${progress('package')}</div></div>
		<div class="cbi-section">${progress('nested')}</div></div>`;
}

test('progress labels and fills fit desktop/mobile form, table, card, scroll and package parents', options, async t => {
	const cdp = await connect(t);
	for (const dark of [false, true]) {
		for (const page of ['admin-system-mounts', 'admin-system-opkg', 'admin-system-package-manager']) {
			for (const width of [1280, 801, 800, 375, 320]) {
				await mount(cdp, progressFixtures(), { page, dark, width });
				const results = await cdp.evaluate(`Array.from(document.querySelectorAll('.cbi-progressbar')).map(bar => {
					const r = bar.getBoundingClientRect(), label = getComputedStyle(bar, '::before');
					const fill = bar.firstElementChild.getBoundingClientRect();
					const clipping = [];
					for (let p = bar.parentElement; p; p = p.parentElement) {
						const s = getComputedStyle(p), b = p.getBoundingClientRect();
						if (/(hidden|clip|auto|scroll)/.test(s.overflowX) && (r.left < b.left - 1 || r.right > b.right + 1)) clipping.push(p.className + ':x');
						if (/(hidden|clip|auto|scroll)/.test(s.overflowY) && (r.top < b.top - 1 || r.bottom > b.bottom + 1)) clipping.push(p.className + ':y');
					}
					return { id: bar.id, clipping, width: r.width, labelHeight: parseFloat(label.height),
						wraps: label.whiteSpace === 'normal' && label.overflowWrap === 'anywhere',
						inFlow: label.position === 'static', fillHeight: fill.height,
						fillRatio: fill.width / r.width, target: parseFloat(bar.firstElementChild.style.width) / 100,
						hasLabelSpace: fill.top >= r.top + parseFloat(label.height) + 3 };
				})`);
				for (const result of results) {
					const context = `${page}/${dark}/${width}/${result.id}`;
					assert.deepEqual(result.clipping, [], `${context}: parent clipping`);
					assert.ok(result.width > 0, context);
					assert.equal(result.wraps && result.inFlow && result.hasLabelSpace, true, `${context}: full label reserved in layout`);
					assert.equal(result.fillHeight, 8, `${context}: track keeps its height`);
					assert.ok(Math.abs(result.fillRatio - result.target) < 0.01, `${context}: percentage fill`);
				}
				assert.ok(results.find(result => result.id === 'narrow').labelHeight > 30, 'long label actually wraps');
				assert.equal(await cdp.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `${page}/${width}: viewport fits`);
			}
		}
	}
});
