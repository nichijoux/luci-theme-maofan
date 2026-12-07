import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-theme-maofan/', import.meta.url);
const source = path => readFileSync(new URL(path, base), 'utf8');
const css = source('htdocs/luci-static/maofan/bootstrap.css') + readdirSync(new URL('src/cascade/', base))
	.filter(name => name.endsWith('.css')).sort().map(name => source(`src/cascade/${name}`)).join('\n')
	.replace(/@import[^;]+;/g, '');
const tooltipJs = source('htdocs/luci-static/maofan/tooltip.js');

async function connect(t) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-tooltip-browser-'));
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
	const { port } = new URL(endpoint);
	const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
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

test('MaoFan tooltip handles positioning, auto-flip, collapsed-nav, native title, dialog top-layer, keyboard, and touch',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to run Chromium tooltip checks', timeout: 60000 }, async t => {
		const cdp = await connect(t);
		await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 700, deviceScaleFactor: 1, mobile: false });
		const html = `<!doctype html><html data-darkmode="false"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
			<style>${css}
				body { margin: 0; height: 700px; }
				#btn-top { position: fixed; left: 20px; top: 6px; }
				#btn-center { position: fixed; left: 420px; top: 320px; }
				#btn-nav { position: fixed; left: 16px; top: 200px; }
				#btn-native { position: fixed; left: 240px; top: 320px; }
				#bar-native { position: fixed; left: 240px; top: 420px; width: 220px; }
				#btn-overflow { position: fixed; left: 620px; top: 320px; width: 80px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
			</style></head>
			<body>
				<button id="btn-top" type="button" data-mf-tooltip="顶部边缘自动翻转提示" data-mf-tooltip-pos="top">Top</button>
				<button id="btn-center" type="button" data-mf-tooltip="第一行提示\n第二行明细" data-mf-tooltip-pos="top">Center</button>
				<a id="btn-nav" href="#status" data-mf-tooltip="状态" data-mf-tooltip-pos="right" data-mf-tooltip-when="collapsed-nav">状态</a>
				<button id="btn-native" type="button" title="第三方原生提示">Native</button>
				<div id="bar-native" class="cbi-progressbar" title="120 MiB / 256 MiB (47%)"><div style="width:47%"></div></div>
				<button id="btn-overflow" type="button" data-mf-tooltip="非常非常长的一段被截断的选项文案" data-mf-tooltip-when="overflow">非常非常长的一段被截断的选项文案</button>
				<dialog id="dlg"><button id="dlg-btn" type="button" data-mf-tooltip="弹窗内顶层提示">In Dialog</button></dialog>
			</body></html>`;

		await cdp.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close();
			new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));`);
		await cdp.evaluate(`new Function(${JSON.stringify(tooltipJs)})();`);

		const res = await cdp.evaluate(`(async () => {
			const wait = ms => new Promise(r => setTimeout(r, ms));
			const waitUntil = async (fn, timeout = 1500) => {
				const deadline = Date.now() + timeout;
				while (Date.now() < deadline) {
					if (fn()) return true;
					await wait(20);
				}
				return Boolean(fn());
			};
			const tip = () => document.getElementById('mf-tooltip');
			const fire = (el, type, init = {}) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', ...init }));

			// 1. Center multi-line tooltip + aria-describedby + live programmatic update
			const center = document.getElementById('btn-center');
			fire(center, 'pointerover');
			await waitUntil(() => Boolean(tip()?.classList.contains('is-open')));
			const t1 = tip();
			if (!t1) throw new Error('Tooltip element #mf-tooltip was not created after pointerover');
			const open1 = t1.classList.contains('is-open');
			const pos1 = t1.getAttribute('data-pos');
			const text1 = t1.textContent;
			const described1 = center.getAttribute('aria-describedby');
			const lightBg = getComputedStyle(t1).backgroundColor;
			window.maofanTooltip.set(center, '已更新实时文案', 'top');
			const updatedText = t1.textContent;
			fire(center, 'pointerout', { relatedTarget: document.body });
			const describedAfter = center.getAttribute('aria-describedby');

			// 2. Auto-flip near top edge (preferred top -> flips to bottom) and stays inside viewport
			const topBtn = document.getElementById('btn-top');
			window.maofanTooltip.show(topBtn);
			const topFlipPos = t1.getAttribute('data-pos');
			const topRect = t1.getBoundingClientRect();
			const topInViewport = topRect.left >= 8 && topRect.top >= 8 && topRect.right <= window.innerWidth - 8;
			window.maofanTooltip.hide(true);

			// 3. Collapsed-nav conditional: ignored when expanded, right-aligned when collapsed
			const navBtn = document.getElementById('btn-nav');
			window.maofanTooltip.show(navBtn);
			const expandedNavOpen = t1.classList.contains('is-open');
			document.documentElement.setAttribute('data-sidebar', 'collapsed');
			window.maofanTooltip.show(navBtn);
			const collapsedNavOpen = t1.classList.contains('is-open');
			const collapsedNavPos = t1.getAttribute('data-pos');
			document.documentElement.removeAttribute('data-sidebar');
			window.maofanTooltip.hide(true);

			// 4. Native [title] progressive interception & restoration
			const nativeBtn = document.getElementById('btn-native');
			window.maofanTooltip.show(nativeBtn);
			const nativeSuppressed = !nativeBtn.hasAttribute('title');
			const nativeText = t1.textContent;
			window.maofanTooltip.hide(true);
			const nativeRestored = nativeBtn.getAttribute('title');

			// 5. .cbi-progressbar[title] must NEVER be intercepted or stripped
			const bar = document.getElementById('bar-native');
			fire(bar, 'pointerover');
			await wait(260);
			const barIgnored = !t1.classList.contains('is-open') && bar.getAttribute('title') === '120 MiB / 256 MiB (47%)';
			fire(bar, 'pointerout', { relatedTarget: document.body });

			// 6. Overflow trigger
			const overflowBtn = document.getElementById('btn-overflow');
			window.maofanTooltip.show(overflowBtn);
			const overflowOpen = t1.classList.contains('is-open');
			window.maofanTooltip.hide(true);

			// 7. Touch pointer must be ignored
			center.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }));
			await wait(260);
			const touchIgnored = !t1.classList.contains('is-open');

			// 8. Top-layer inside showModal() <dialog> + Escape dismiss + dark mode color
			const dlg = document.getElementById('dlg');
			dlg.showModal();
			const dlgBtn = document.getElementById('dlg-btn');
			document.documentElement.setAttribute('data-darkmode', 'true');
			window.maofanTooltip.show(dlgBtn);
			const dlgOpen = t1.classList.contains('is-open');
			const dlgPopoverOpen = typeof t1.matches === 'function' && t1.matches(':popover-open');
			const darkBg = getComputedStyle(t1).backgroundColor;
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			const escClosed = !t1.classList.contains('is-open');
			dlg.close();

			return {
				open1, pos1, text1, described1, lightBg, updatedText, describedAfter,
				topFlipPos, topInViewport,
				expandedNavOpen, collapsedNavOpen, collapsedNavPos,
				nativeSuppressed, nativeText, nativeRestored,
				barIgnored, overflowOpen, touchIgnored,
				dlgOpen, dlgPopoverOpen, darkBg, escClosed
			};
		})()`);

		assert.equal(res.open1, true, 'hover opens tooltip');
		assert.equal(res.pos1, 'top');
		assert.equal(res.text1, '第一行提示\n第二行明细', 'preserves multi-line breaks');
		assert.equal(res.described1, 'mf-tooltip', 'links aria-describedby while open');
		assert.equal(res.updatedText, '已更新实时文案', 'live programmatic set updates open tooltip');
		assert.equal(res.describedAfter, null, 'clears aria-describedby on hide');
		assert.equal(res.topFlipPos, 'bottom', 'auto-flips from top to bottom near top edge');
		assert.equal(res.topInViewport, true, 'clamps inside viewport bounds');
		assert.equal(res.expandedNavOpen, false, 'collapsed-nav tooltip stays silent when sidebar is expanded');
		assert.equal(res.collapsedNavOpen, true, 'collapsed-nav tooltip opens when sidebar is collapsed');
		assert.equal(res.collapsedNavPos, 'right', 'collapsed-nav tooltip aligns to the right');
		assert.equal(res.nativeSuppressed, true, 'suppresses native browser title while active');
		assert.equal(res.nativeText, '第三方原生提示');
		assert.equal(res.nativeRestored, '第三方原生提示', 'restores native title on leave');
		assert.equal(res.barIgnored, true, 'leaves .cbi-progressbar[title] untouched');
		assert.equal(res.overflowOpen, true, 'overflow trigger opens for truncated text');
		assert.equal(res.touchIgnored, true, 'touch events never leave stuck tooltips');
		assert.equal(res.dlgOpen, true, 'tooltip opens inside modal dialog');
		assert.equal(res.dlgPopoverOpen, true, 'uses browser top-layer popover above modal dialog');
		assert.notEqual(res.lightBg, res.darkBg, 'dark mode adapts tooltip elevation surface');
		assert.equal(res.escClosed, true, 'Escape immediately dismisses open tooltip');
	});
