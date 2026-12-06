import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import test from 'node:test';

// Opt in with MAOFAN_TEST_BROWSER=/path/to/chrome (or Edge). No browser dependency in CI.
const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-theme-maofan/', import.meta.url);
const source = path => readFileSync(new URL(path, base), 'utf8');
const css = source('htdocs/luci-static/maofan/bootstrap.css') + readdirSync(new URL('src/cascade/', base))
	.filter(name => name.endsWith('.css')).sort().map(name => source(`src/cascade/${name}`)).join('\n')
	.replace(/@import[^;]+;/g, '');
const helpers = source('src/theme/00-helpers.js');
const firewall = source('src/theme-pages/firewall-status.js');
const routes = source('src/theme-pages/routes-processes.js');

async function connect(t) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-status-browser-'));
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run',
		'--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${directory}`, 'about:blank'],
	{ stdio: ['ignore', 'ignore', 'pipe'] });
	t.after(async () => {
		if (child.exitCode === null) {
			const exit = once(child, 'exit');
			child.kill();
			await exit;
		}
		rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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

function fixture(page) {
	const row = (pid, command = 'ACCEPT') => `<tr class="tr"><td>${pid}</td><td>root</td><td>${command}</td><td>2%</td><td>3%</td><td><button>终止</button></td></tr>`;
	const table = `<table class="table"><tbody>${row(100)}${row(200, 'DROP')}</tbody></table>`;
	if (page.endsWith('processes')) return table;
	if (page.endsWith('routes')) return `<h3>IPv4 路由</h3>${table}<h3>IPv6 路由</h3>${table}`;
	return ['Filter', 'NAT', 'Mangle', 'Raw'].map(name => `<div data-table="ipv4-${name}"><h3>${name}</h3><div>
		<div data-chain="INPUT"><h4><em>INPUT</em><a href="#native">引用</a></h4>${table}</div>
		<div data-chain="OUTPUT"><h4>OUTPUT</h4>${table}</div></div></div>`).join('');
}

async function mount(cdp, page, width = 1280) {
	await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
	const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>
		<body data-page="${page}"><main id="maincontent" class="container"><div id="view">${fixture(page)}</div></main></body></html>`;
	await cdp.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close();
		window.groupMounts = [];
		window.refresh = null;
		var root = document.getElementById('view');
		var insert = root.insertBefore;
		root.insertBefore = function(node, anchor) {
			if (node.classList.contains('mf-fw-controls'))
				groupMounts.push(Array.from(node.querySelectorAll('.mf-fw-seg')).map(group => group.children.length));
			return insert.call(this, node, anchor);
		};
		var mount = new Function(${JSON.stringify(helpers + '\n' + (page.endsWith('routes') || page.endsWith('processes') ? routes : firewall) + '\nreturn ' + (page.endsWith('routes') || page.endsWith('processes') ? 'mountThemeRoutesAndProcesses' : 'mountThemeFirewallStatus') + ';')})(document);
		mount(function(scan, batch) { window.refresh = batch; scan(root); });`);
}

test('package styles parse without native CSS nesting',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to inspect stylesheet rules', timeout: 60000 }, async t => {
		const cdp = await connect(t);
		const packages = new URL('../packages/', import.meta.url);
		const files = readdirSync(packages, { recursive: true, withFileTypes: true })
			.filter(entry => entry.isFile() && entry.name.endsWith('.css')
				&& !entry.parentPath.split(/[\\/]/).includes('vendor'));
		assert.ok(files.length > 0);
		for (const entry of files) {
			const path = join(entry.parentPath, entry.name);
			const text = readFileSync(path, 'utf8').replace(/@import[^;]+;/g, '');
			const result = await cdp.evaluate(`(() => {
				const sheet = new CSSStyleSheet();
				sheet.replaceSync(${JSON.stringify(text)});
				const nested = [];
				function inspect(rules) {
					for (const rule of rules) {
						if (rule.type === CSSRule.STYLE_RULE && rule.cssRules?.length)
							nested.push(rule.selectorText);
						if (rule.cssRules) inspect(rule.cssRules);
					}
				}
				inspect(sheet.cssRules);
				return { count: sheet.cssRules.length, nested };
			})()`);
			assert.ok(result.count > 0, `${path}: stylesheet parses`);
			assert.deepEqual(result.nested, [], `${path}: selectors must be flat`);
		}
	});

test('status cards browser regression: grouped filters, mobile icon, motion, keyboard and refresh',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to run Chromium layout/motion checks', timeout: 60000 }, async t => {
		const cdp = await connect(t);
		for (const page of ['admin-status-iptables', 'admin-status-nftables']) {
			await mount(cdp, page);
			assert.deepEqual(await cdp.evaluate('groupMounts'), [[5, 5]], 'both groups are complete at first insertion');
			assert.deepEqual(await cdp.evaluate(`Array.from(document.querySelectorAll('[data-group="table"] button')).map(b => b.textContent)`),
				['全部表', 'Filter', 'NAT', 'Mangle', 'Raw']);
			assert.equal(await cdp.evaluate(`new Set(Array.from(document.querySelectorAll('[data-group="table"] button')).map(b => b.getBoundingClientRect().top)).size`), 1);
			assert.equal(await cdp.evaluate(`new Set(Array.from(document.querySelectorAll('[data-group="target"] button')).map(b => b.getBoundingClientRect().top)).size`), 1);
			for (const width of [320, 375, 800]) {
				await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
				await cdp.evaluate(`Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {})))`);
				assert.equal(await cdp.evaluate(`(() => {
					const input = document.querySelector('.mf-fw-search').getBoundingClientRect();
					const icon = document.querySelector('.mf-fw-search-icon').getBoundingClientRect();
					return icon.left > input.left && icon.right < input.left + 34 && icon.top > input.top && icon.bottom < input.bottom
						&& Math.abs((icon.top + icon.bottom) / 2 - (input.top + input.bottom) / 2) < 1;
				})()`), true, `${page}: ${width}px search icon stays inside input`);
				assert.equal(await cdp.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, 'no viewport overflow');
			}
			assert.equal(await cdp.evaluate(`(() => {
				const probe = document.createElement('div'); probe.className = 'mf-fw-search-wrap';
				probe.innerHTML = '<input class="mf-fw-search"><button hidden>×</button>';
				document.getElementById('view').appendChild(probe);
				const position = getComputedStyle(probe).position; probe.remove(); return position;
			})()`), 'static', 'the previous div structure reproduces the mobile toolbar collision');
			assert.deepEqual(await cdp.evaluate(`(() => {
				const group = document.querySelector('[data-group="table"]');
				const changes = [];
				const observer = new MutationObserver(records => changes.push(...records)); observer.observe(group, { childList: true });
				const extra = document.createElement('div'); extra.dataset.table = 'ipv4-Security'; extra.innerHTML = '<h3>Security</h3><div></div>';
				document.getElementById('view').appendChild(extra);
				refresh([{ type: 'childList', target: document.getElementById('view'), addedNodes: [extra] }]);
				return new Promise(resolve => requestAnimationFrame(() => {
					const records = changes.concat(observer.takeRecords()); observer.disconnect();
					resolve(records.map(r => r.addedNodes.length));
				}));
			})()`), [6], 'table options publish in one replacement');
		}

		for (const page of ['admin-status-iptables', 'admin-status-nftables', 'admin-status-routes', 'admin-status-processes']) {
			await mount(cdp, page);
			const selector = page.endsWith('routes') || page.endsWith('processes') ? '.mf-status-card' : '[data-table]';
			await cdp.evaluate(`window.card = document.querySelector(${JSON.stringify(selector)}); window.head = card.querySelector('h3');`);
			const expanded = await cdp.evaluate('card.getBoundingClientRect().height');
			await cdp.evaluate(`head.focus(); head.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));`);
			assert.equal(await cdp.evaluate('head.getAttribute("aria-expanded")'), 'false');
			assert.equal(await cdp.evaluate('head.nextElementSibling.inert'), true);
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), true, `${page} animates closing`);
			await cdp.evaluate('card._mfCollapseAnimation.finished');
			const collapsed = await cdp.evaluate('card.getBoundingClientRect().height');
			assert.ok(collapsed < expanded, `${page} closes its body`);
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), false);
			await cdp.evaluate(`head.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));`);
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), true, `${page} animates opening`);
			await cdp.evaluate('card._mfCollapseAnimation.finished');
			assert.equal(await cdp.evaluate('card.getBoundingClientRect().height'), expanded);
			await cdp.evaluate('head.click(); head.click(); head.click();');
			await cdp.evaluate('card._mfCollapseAnimation.finished');
			assert.equal(await cdp.evaluate('card.getBoundingClientRect().height'), collapsed, 'rapid reversal settles correctly');
			await cdp.evaluate(`var input = document.querySelector('.mf-fw-search'); input.value = 'ACCEPT'; input.dispatchEvent(new Event('input'));`);
			assert.equal(await cdp.evaluate('head.getAttribute("aria-expanded")'), 'true');
			assert.equal(await cdp.evaluate('head.nextElementSibling.inert'), false);
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), false, 'search synchronizes without animation');
			await cdp.evaluate('head.click();');
			await cdp.evaluate(`refresh([{ type: 'characterData', target: card.querySelector('td') }]); new Promise(resolve => requestAnimationFrame(resolve));`);
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), false, 'refresh cancels stale height animation');
			assert.equal(await cdp.evaluate('head.getAttribute("aria-expanded")'), 'false', 'refresh preserves collapse during search');
			await cdp.evaluate('document.querySelector(".mf-fw-search-clear").click();');
			assert.equal(await cdp.evaluate('head.getAttribute("aria-expanded")'), 'false', 'clearing restores manual collapse');
			await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
			await cdp.evaluate('head.click();');
			assert.equal(await cdp.evaluate('card.hasAttribute("data-mf-animating")'), false, 'reduced motion skips height animation');
			assert.equal(await cdp.evaluate('getComputedStyle(head.querySelector(".mf-fw-chevron")).transitionDuration'), '0s');
			await cdp.send('Emulation.setEmulatedMedia', { features: [] });
			if (page.endsWith('iptables') || page.endsWith('nftables')) {
				await cdp.evaluate('window.chain = card.querySelector("[data-chain]"); window.chainHead = chain.querySelector("h4"); chainHead.click();');
				assert.equal(await cdp.evaluate('chain.hasAttribute("data-mf-animating")'), true);
				await cdp.evaluate('chain._mfCollapseAnimation.finished');
				assert.equal(await cdp.evaluate('chainHead.nextElementSibling.tagName'), 'TABLE');
				assert.equal(await cdp.evaluate('chainHead.nextElementSibling.inert'), true);
				assert.equal(await cdp.evaluate(`(() => { const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); chainHead.querySelector('a').dispatchEvent(event); return event.defaultPrevented; })()`), false, 'nested native links retain their Enter key');
				await cdp.evaluate(`chainHead.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); chain._mfCollapseAnimation.finished;`);
				assert.equal(await cdp.evaluate('chainHead.getAttribute("aria-expanded")'), 'true');
			}
		}
	});
