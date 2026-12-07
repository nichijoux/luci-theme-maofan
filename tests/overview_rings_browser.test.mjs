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
const helpers = source('src/theme/00-helpers.js');
const statusPages = source('src/theme/status-pages.js');

async function connect(t) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-ov-rings-'));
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

function barRow(label, title, width) {
	return `<div class="tr"><div class="td left" width="33%">${label}</div><div class="td left"><div class="cbi-progressbar" title="${title}"><div style="width:${width}"></div></div></div></div>`;
}

function overviewMarkup() {
	return `
		<h2>状态</h2>
		<div id="includes" style="display:flex;flex-direction:column">
			<div class="cbi-section" id="sec-system">
				<h3>系统</h3>
				<div>
					<div class="table">
						<div class="tr"><div class="td left" width="33%">主机名</div><div class="td left">ImmortalWrt</div></div>
						<div class="tr"><div class="td left" width="33%">运行时间</div><div class="td left">3d 12h 15m</div></div>
					</div>
				</div>
			</div>
			<div class="cbi-section" id="sec-memory">
				<h3>内存</h3>
				<div id="mem-wrap">
					<div class="table">
						${barRow('总可用', '450.56 MiB / 512.00 MiB (88%)', '88%')}
						${barRow('已使用', '199.55 MiB / 512.00 MiB (39%)', '39%')}
						${barRow('已缓冲', '42.10 MiB / 512.00 MiB (8%)', '8%')}
						${barRow('已缓存', '118.20 MiB / 512.00 MiB (23%)', '23%')}
					</div>
				</div>
			</div>
			<div class="cbi-section" id="sec-storage">
				<h3>存储</h3>
				<div id="stor-wrap">
					<div class="table">
						${barRow('磁盘空间', '205.40 MiB / 248.00 MiB (83%)', '83%')}
						${barRow('临时空间', '0.00 B / 256.00 MiB (0%)', '0%')}
					</div>
				</div>
			</div>
			<div class="cbi-section" id="sec-network">
				<h3>网络</h3>
				<div>
					<div class="table">
						${barRow('活跃连接', '241 / 65536 (0%)', '0%')}
					</div>
				</div>
			</div>
		</div>`;
}

async function mountPage(cdp, page = 'admin-status-overview', width = 1280, dark = false) {
	await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width <= 480 });
	const html = `<!doctype html><html data-darkmode="${dark}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><style>${css}</style></head>
		<body data-page="${page}"><main id="maincontent" class="container"><div id="view">${overviewMarkup()}</div></main></body></html>`;
	await cdp.evaluate(`document.open(); document.write(${JSON.stringify(html)}); document.close();
		var main = document.getElementById('maincontent');
		window.triggerScan = null;
		var mount = new Function(${JSON.stringify('"use strict";\n' + helpers + '\n' + statusPages + '\nreturn mountThemeStatusPages;')})();
		mount(function(scan) { window.triggerScan = scan; scan(main); });`);
}

test('overview memory and storage rings render, classify tones, update in-place, and stay responsive',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER to run Chromium layout checks', timeout: 60000 }, async t => {
		const cdp = await connect(t);
		await mountPage(cdp, 'admin-status-overview', 1280, false);

		const state = await cdp.evaluate(`(() => {
			const memSec = document.getElementById('sec-memory');
			const storSec = document.getElementById('sec-storage');
			const sysSec = document.getElementById('sec-system');
			const netSec = document.getElementById('sec-network');
			const memCards = Array.from(memSec.querySelectorAll('.mf-ov-ring-card'));
			const storCards = Array.from(storSec.querySelectorAll('.mf-ov-ring-card'));
			return {
				memSourceHidden: getComputedStyle(document.getElementById('mem-wrap')).display === 'none',
				storSourceHidden: getComputedStyle(document.getElementById('stor-wrap')).display === 'none',
				sysUntouched: !sysSec.querySelector('.mf-ov-rings'),
				netUntouched: !netSec.querySelector('.mf-ov-rings') && getComputedStyle(netSec.querySelector('.cbi-progressbar')).display !== 'none',
				memCount: memCards.length,
				storCount: storCards.length,
				memTones: memCards.map(c => Array.from(c.classList).find(k => k.startsWith('tone-'))),
				memPcts: memCards.map(c => c.querySelector('.mf-ov-ring-pct').textContent),
				memLabels: memCards.map(c => c.querySelector('.mf-ov-ring-label').textContent),
				memUsed: memCards.map(c => c.querySelector('.mf-ov-ring-used').textContent),
				memTotal: memCards.map(c => c.querySelector('.mf-ov-ring-total').textContent),
				storTones: storCards.map(c => Array.from(c.classList).find(k => k.startsWith('tone-'))),
				zeroArcVis: storCards[1].querySelector('.mf-ov-ring-arc').getAttribute('visibility'),
				desktopMemRows: new Set(memCards.map(c => Math.round(c.getBoundingClientRect().top))).size,
				desktopStorRows: new Set(storCards.map(c => Math.round(c.getBoundingClientRect().top))).size,
				noOverflow: document.documentElement.scrollWidth <= innerWidth
			};
		})()`);

		assert.equal(state.memSourceHidden, true, 'native memory progressbar wrapper is hidden');
		assert.equal(state.storSourceHidden, true, 'native storage progressbar wrapper is hidden');
		assert.equal(state.sysUntouched, true, 'system KV section is untouched');
		assert.equal(state.netUntouched, true, 'network active connections progressbar is untouched');
		assert.equal(state.memCount, 4);
		assert.equal(state.storCount, 2);
		assert.deepEqual(state.memTones, ['tone-ok', 'tone-accent', 'tone-buffer', 'tone-cache'],
			'88% Total Available must be healthy green (tone-ok), not warn/danger');
		assert.deepEqual(state.memPcts, ['88%', '39%', '8%', '23%']);
		assert.deepEqual(state.memLabels, ['总可用', '已使用', '已缓冲', '已缓存']);
		assert.deepEqual(state.memUsed, ['450.56 MiB', '199.55 MiB', '42.10 MiB', '118.20 MiB']);
		assert.deepEqual(state.memTotal, ['/ 512.00 MiB', '/ 512.00 MiB', '/ 512.00 MiB', '/ 512.00 MiB']);
		assert.deepEqual(state.storTones, ['tone-warn', 'tone-accent'], '83% Disk space is warn, 0% Temp space is accent');
		assert.equal(state.zeroArcVis, 'hidden', '0% ring hides arc so rounded linecap leaves no dot');
		assert.equal(state.desktopMemRows, 1, '4 memory cards sit cleanly on 1 row on wide desktop');
		assert.equal(state.desktopStorRows, 1, '2 storage cards sit cleanly on 1 row on wide desktop');
		assert.equal(state.noOverflow, true);

		// Simulate 5-second LuCI dom.content(memWrap, newTable) poll: low available memory + Swap added
		const pollResult = await cdp.evaluate(`(() => {
			const memSec = document.getElementById('sec-memory');
			const prevGrid = memSec.querySelector('.mf-ov-rings');
			const prevFirstCard = prevGrid.children[0];
			const prevFirstArc = prevFirstCard.querySelector('.mf-ov-ring-arc');
			const wrap = document.getElementById('mem-wrap');
			wrap.innerHTML = '<div class="table">'
				+ '<div class="tr"><div class="td left">Total Available</div><div class="td left"><div class="cbi-progressbar" title="38.40 MiB / 512.00 MiB (8%)"><div style="width:8%"></div></div></div></div>'
				+ '<div class="tr"><div class="td left">Used</div><div class="td left"><div class="cbi-progressbar" title="473.60 MiB / 512.00 MiB (93%)"><div style="width:93%"></div></div></div></div>'
				+ '<div class="tr"><div class="td left">Buffered</div><div class="td left"><div class="cbi-progressbar" title="25.60 MiB / 512.00 MiB (5%)"><div style="width:5%"></div></div></div></div>'
				+ '<div class="tr"><div class="td left">Cached</div><div class="td left"><div class="cbi-progressbar" title="51.20 MiB / 512.00 MiB (10%)"><div style="width:10%"></div></div></div></div>'
				+ '<div class="tr"><div class="td left">Swap free</div><div class="td left"><div class="cbi-progressbar" title="512.00 MiB / 512.00 MiB (100%)"><div style="width:100%"></div></div></div></div>'
				+ '</div>';
			window.triggerScan(wrap);
			const nextGrid = memSec.querySelector('.mf-ov-rings');
			const cards = Array.from(nextGrid.querySelectorAll('.mf-ov-ring-card'));
			return {
				reusedGrid: prevGrid === nextGrid,
				reusedCard: prevFirstCard === cards[0],
				reusedArc: prevFirstArc === cards[0].querySelector('.mf-ov-ring-arc'),
				count: cards.length,
				tones: cards.map(c => Array.from(c.classList).find(k => k.startsWith('tone-'))),
				firstPct: cards[0].querySelector('.mf-ov-ring-pct').textContent,
				firstOffset: cards[0].querySelector('.mf-ov-ring-arc').getAttribute('stroke-dashoffset'),
				swapLabel: cards[4].querySelector('.mf-ov-ring-label').textContent
			};
		})()`);

		assert.equal(pollResult.reusedGrid, true, '5s LuCI poll reuses persistent ring grid');
		assert.equal(pollResult.reusedCard, true, '5s LuCI poll updates existing ring card in-place');
		assert.equal(pollResult.reusedArc, true, '5s LuCI poll keeps SVG arc node for smooth transition');
		assert.equal(pollResult.count, 5);
		assert.deepEqual(pollResult.tones, ['tone-danger', 'tone-danger', 'tone-buffer', 'tone-cache', 'tone-ok'],
			'8% Available is danger, 93% Used is danger, 100% Swap free is healthy ok');
		assert.equal(pollResult.firstPct, '8%');
		assert.equal(pollResult.firstOffset, '92.000');
		assert.equal(pollResult.swapLabel, 'Swap free');

		// Responsive check across tablet, mobile, ultra-narrow, and dark mode
		for (const width of [800, 375, 320]) {
			await mountPage(cdp, 'admin-status-overview', width, width === 375);
			const layout = await cdp.evaluate(`(() => {
				const memCards = Array.from(document.querySelectorAll('#sec-memory .mf-ov-ring-card'));
				const rows = new Set(memCards.map(c => Math.round(c.getBoundingClientRect().top))).size;
				const darkStroke = getComputedStyle(memCards[2].querySelector('.mf-ov-ring-arc')).stroke;
				return {
					noOverflow: document.documentElement.scrollWidth <= innerWidth,
					rows,
					darkStroke,
					allPositiveWidth: memCards.every(c => c.getBoundingClientRect().width >= 110)
				};
			})()`);
			assert.equal(layout.noOverflow, true, `no horizontal overflow at ${width}px`);
			assert.equal(layout.rows, width <= 320 ? 4 : 2,
				width <= 320 ? 'ultra-narrow viewport stacks to 1-column horizontal cards' : `4 memory cards form symmetric 2x2 grid at ${width}px`);
			assert.equal(layout.allPositiveWidth, true, `cards keep usable width at ${width}px`);
			if (width === 375)
				assert.equal(layout.darkStroke, 'rgb(96, 165, 250)', 'dark mode buffer ring uses bright sky blue');
		}

		// Page gating: non-overview pages must not transform progressbars
		await mountPage(cdp, 'admin-network-network', 1280, false);
		assert.equal(await cdp.evaluate(`document.querySelectorAll('.mf-ov-rings').length`), 0,
			'non-overview pages stay completely untouched');
	});
