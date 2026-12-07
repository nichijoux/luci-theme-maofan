import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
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

async function connect(t) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-resource-browser-'));
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
	t.after(async () => {
		if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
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
	const { port } = new URL(endpoint);
	const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
	const ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
	await once(ws, 'open');
	t.after(() => ws.close());
	let sequence = 0;
	const pending = new Map();
	ws.addEventListener('message', event => {
		const message = JSON.parse(event.data), request = pending.get(message.id);
		if (!request) return;
		pending.delete(message.id);
		if (message.error) request.reject(new Error(JSON.stringify(message.error)));
		else request.resolve(message.result);
	});
	const send = (method, params = {}) => new Promise((resolve, reject) => {
		const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
	});
	const evaluate = async expression => {
		const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
		if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
		return result.result.value;
	};
	return { send, evaluate };
}

function source() {
	return `
const modules = ${JSON.stringify(modules)};
const cache = new Map();
function load(name) {
	if (cache.has(name)) return cache.get(name);
	const scope = { baseclass: { extend: value => value } };
	for (const match of modules[name].matchAll(/'require maofan\\.([\\w_]+) as (\\w+)';/g)) scope[match[2]] = load(match[1]);
	const value = new Function(...Object.keys(scope), modules[name])(...Object.values(scope));
	cache.set(name, value); return value;
}
const dom = load('dom');
window.hw = load('router_status').create(dom.el('h3', '', '路由器状态'), {
	networkGet: async () => ({ ok: false }), networkSave: async () => ({ ok: false })
}, () => {});
document.getElementById('mount').appendChild(hw.el);
window.update = (memory, storage, layout) => hw.update({ memory, storage, features: {},
	temperatures: { cpu: 52, wifi: 48, wifi_details: [] }, settings: { temp_layout: layout } });
window.update({ total: 1000, available: 250 }, { btotal: 104857600, bavail: 15728640, frsize: 1024 }, 'grid');
`;
}

async function mount(cdp) {
	await cdp.evaluate(`document.open(); document.write(${JSON.stringify('<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}body{min-height:100vh}</style><style>' + css + '</style></head><body><div id="mount" class="mf-dashboard" style="width:100%;max-width:700px;margin:auto"></div></body></html>')}); document.close();`);
	await cdp.evaluate(source());
	await cdp.evaluate(`window.update({ total: 1000, available: 250 }, { btotal: 104857600, bavail: 15728640, frsize: 1024 }, 'grid')`);
}

test('resource SVG rings stay legible and responsive across themes, sizes, values and reduced motion',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to run native resource-ring layout checks', timeout: 60000 }, async t => {
		const cdp = await connect(t);
		await mount(cdp);
		for (const width of [320, 375, 768, 1280]) {
			await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
			for (const dark of [false, true]) {
				await cdp.evaluate(`document.documentElement.setAttribute('data-darkmode', ${JSON.stringify(dark ? 'true' : 'false')}); window.update({ total: 1000, available: 250 }, { btotal: 104857600, bavail: 15728640, frsize: 1024 }, 'grid');`);
				await cdp.evaluate(`new Promise(resolve => setTimeout(resolve, 220))`);
				const layout = await cdp.evaluate(`(() => {
					const root=document.querySelector('.mf-dashboard'), card=document.querySelector('.mf-hw-card');
					const pair=document.querySelector('.mf-hw-resources'), items=[...pair.children];
					return {width:innerWidth,scroll:document.documentElement.scrollWidth,card:card.getBoundingClientRect().width,
						pair:pair.getBoundingClientRect().width,items:items.map(x=>x.getBoundingClientRect().width),
						rings:items.map(x=>x.querySelector('svg').getBoundingClientRect().width),
						detailsClipped:items.map(x=>{ const d=x.querySelector('.mf-resource-detail'); return d.scrollWidth > d.clientWidth + 1; }),
						values:items.map(x=>x.querySelector('.mf-resource-value').textContent),
						stroke:getComputedStyle(items[0].querySelector('.mf-resource-arc')).stroke,
						theme:getComputedStyle(root).color, temp:card.querySelectorAll('.mf-temp-gauge').length};
				})()`);
				assert.equal(layout.scroll, width, `${width}px viewport has no horizontal overflow (${dark ? 'dark' : 'light'})`);
				assert.deepEqual(layout.detailsClipped, [false, false], `${width}px resource details must not truncate`);
				assert.deepEqual(layout.values, ['75%', '85%']);
				assert.deepEqual(layout.rings, [56, 56]);
				assert.equal(layout.stroke, dark ? 'rgb(245, 196, 81)' : 'rgb(212, 136, 6)');
				assert.equal(layout.temp, 2, 'existing temperature gauges remain intact');
				assert.match(await cdp.evaluate(`getComputedStyle(document.querySelector('.mf-resource-arc')).transitionDuration`), /^0\.28s/);
				await cdp.evaluate(`window.update({total:100,available:50},{btotal:1048576,bavail:524288,frsize:1024},'grid')`);
				await cdp.evaluate(`new Promise(resolve => setTimeout(resolve, 220))`);
				assert.equal(await cdp.evaluate(`document.querySelector('.mf-resource').className`), 'mf-resource tone-normal');

				await cdp.evaluate(`window.update({total:100,available:0},{btotal:100,bavail:0,frsize:1024},'stack')`);
				await cdp.evaluate(`new Promise(resolve => setTimeout(resolve, 220))`);
				const full = await cdp.evaluate(`(() => { const items=[...document.querySelectorAll('.mf-resource')]; return {
					values:items.map(x=>x.querySelector('.mf-resource-value').textContent),
					warnings:items.map(x=>x.className),offset:items.map(x=>x.querySelector('.mf-resource-arc').getAttribute('stroke-dashoffset')),
					visibility:items.map(x=>x.querySelector('.mf-resource-arc').getAttribute('visibility')),
					labels:items.map(x=>x.getAttribute('aria-label')),
					stack:document.querySelector('.mf-hw-card').classList.contains('is-temp-stack'),
					warningColor:getComputedStyle(items[0].querySelector('.mf-resource-arc')).stroke}; })()`);
				assert.deepEqual(full.values, ['100%', '100%']);
				assert.deepEqual(full.offset, ['0.000', '0.000']);
				assert.deepEqual(full.visibility, ['visible', 'visible']);
				assert.ok(full.warnings.every(name => name.includes('tone-danger')));
				assert.ok(full.labels[1].includes('空间不足'));
				assert.doesNotMatch(full.labels[0], /空间不足/);
				assert.equal(full.stack, true);
				assert.equal(full.warningColor, dark ? 'rgb(255, 107, 114)' : 'rgb(229, 72, 77)');

				await cdp.evaluate(`window.update({total:100,available:100},{btotal:100,bavail:100,frsize:1024},'grid')`);
				assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('.mf-resource-arc')).map(x=>x.getAttribute('visibility'))`), ['hidden', 'hidden']);
				await cdp.evaluate(`window.update({total:100,available:101},{btotal:100,bavail:101,frsize:1024},'grid')`);
				assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('.mf-resource-value')).map(x=>x.textContent)`), ['—', '—']);
				assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('.mf-resource')).map(x=>x.className.includes('tone-unknown') && x.getAttribute('aria-label').includes('数据不可用'))`), [true, true]);
			}
		}
		await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
		assert.equal(await cdp.evaluate(`getComputedStyle(document.querySelector('.mf-resource-arc')).transitionDuration`), '0s');
	});
