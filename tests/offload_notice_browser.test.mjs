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
const script = `
const modules = ${JSON.stringify(modules).replace(/</g, '\\u003c')}, cache = new Map();
function load(name) {
	if (cache.has(name)) return cache.get(name);
	const scope = { baseclass: { extend: value => value } };
	for (const match of modules[name].matchAll(/'require maofan\\.([\\w_]+) as (\\w+)';/g)) scope[match[2]] = load(match[1]);
	const value = new Function(...Object.keys(scope), modules[name])(...Object.values(scope));
	cache.set(name, value); return value;
}
window.ui = load('dashboard_layout').create(document.getElementById('mount'), {}, {});
ui.offloadNotice.update({ offload: { enabled: true, mode: 'hw' } });
`;

test('clients offload notice wraps in both themes, dismisses by keyboard and remains dismissed after reload',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to run offload notice browser checks', timeout: 60000 }, async t => {
		const page = '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}</style><style>'
			+ css + '</style></head><body><div id="mount" class="mf-dashboard"></div><script>' + script + '</script></body></html>';
		const server = createServer((request, response) => { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(page); });
		server.listen(0, '127.0.0.1'); await once(server, 'listening');
		t.after(() => new Promise(resolve => server.close(resolve)));
		const directory = mkdtempSync(join(tmpdir(), 'maofan-offload-browser-'));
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
		const targets = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/list`)).json();
		const ws = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
		await once(ws, 'open'); t.after(() => ws.close());
		let sequence = 0;
		const pending = new Map();
		ws.addEventListener('message', event => {
			const message = JSON.parse(event.data), request = pending.get(message.id);
			if (!request) return;
			pending.delete(message.id);
			if (message.error) request.reject(new Error(JSON.stringify(message.error))); else request.resolve(message.result);
		});
		const send = (method, params = {}) => new Promise((resolve, reject) => {
			const id = ++sequence; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params }));
		});
		const evaluate = async expression => {
			const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
			if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
			return result.result.value;
		};
		const navigate = async (method, params = {}) => {
			let handler;
			const loaded = new Promise(resolve => {
				handler = event => { if (JSON.parse(event.data).method === 'Page.loadEventFired') resolve(); };
				ws.addEventListener('message', handler);
			});
			await send(method, params); await loaded; ws.removeEventListener('message', handler);
		};
		await send('Page.enable');
		await navigate('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
		for (const width of [320, 375, 768, 1280]) {
			await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
			for (const dark of [false, true]) {
				await evaluate(`document.documentElement.setAttribute('data-darkmode', '${dark}'); ui.offloadNotice.update({offload:{enabled:true,mode:'sfe'}})`);
				const state = await evaluate(`(() => {
					const n=document.querySelector('.mf-offload-notice'), b=n.querySelector('button'), text=n.querySelector('span');
					const rect=n.getBoundingClientRect(), button=b.getBoundingClientRect();
					return { visible:getComputedStyle(n).display!=='none', inside:!!n.closest('.mf-devices-card'),
						text:text.textContent, clipped:text.scrollWidth>text.clientWidth+1,
						buttonInside:button.right<=rect.right && button.left>=rect.left,
						background:getComputedStyle(n).backgroundColor, foreground:getComputedStyle(n).color };
				})()`);
				assert.equal(state.visible, true); assert.equal(state.inside, true);
				assert.equal(state.clipped, false, `${width}px text must wrap`);
				assert.equal(state.buttonInside, true, `${width}px dismiss button stays inside notice`);
				assert.match(state.text, /SFE 加速.*统计/);
				assert.notEqual(state.foreground, state.background);
			}
		}
		await send('Page.bringToFront');
		await send('Emulation.setFocusEmulationEnabled', { enabled: true });
		await evaluate(`document.querySelector('.mf-offload-notice-dismiss').focus()`);
		assert.equal(await evaluate(`document.activeElement.classList.contains('mf-offload-notice-dismiss') && document.hasFocus()`), true);
		await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
		await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
		assert.equal(await evaluate(`getComputedStyle(ui.offloadNotice.el).display`), 'none');
		await navigate('Page.reload');
		assert.equal(await evaluate(`getComputedStyle(ui.offloadNotice.el).display`), 'none', 'dismissal survives actual page reload');
	});
