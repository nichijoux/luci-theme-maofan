import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { connect } from './browser-runtime.mjs';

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
		t.after(() => { server.close(); server.closeAllConnections(); });
		const { send, navigate, evaluate } = await connect(t);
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
