import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/luci-app-maofan/', import.meta.url);
const resources = new URL('htdocs/luci-static/resources/maofan/', base);
const modules = Object.fromEntries(readdirSync(resources).filter(name => name.endsWith('.js'))
	.map(name => [name.slice(0, -3), readFileSync(new URL(name, resources), 'utf8')]));
const cssBase = new URL('src/dashboard/', base);
const css = readdirSync(cssBase).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL(name, cssBase), 'utf8')).join('\n');

function fixture(mode) {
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
(async () => {
	const icons = load('icons'), format = load('format'), controls = load('dashboard_controls').create();
	const root = document.getElementById('root');
	const entries = Array.from({ length: 30 }, (_, i) => ({
		proto: i % 2 === 0 ? 'tcp' : 'udp',
		state: i % 3 === 0 ? 'ESTABLISHED' : 'TIME_WAIT',
		device_name: i % 2 === 0 ? '路由器自身' : 'HP-FnOS',
		src_ip: '192.168.31.' + (1 + (i % 10)),
		src_port: 40000 + i,
		dst_ip: '203.0.113.' + (10 + i),
		dst_port: i % 2 === 0 ? 443 : 53,
		service: i % 2 === 0 ? 'HTTPS' : 'DNS',
		timeout: 120 + i,
		bytes: 4096 * (i + 1)
	}));
	const api = {
		connections: async () => ({
			summary: { total: 241, max: 65536, tcp: 121, tcp_established: 63, tcp_closing: 55, udp: 116, udp_assured: 9, other: 4 },
			devices: [
				{ is_router: true, name: '路由器自身', ip: '192.168.31.1', count: 121, tcp: 70, udp: 51 },
				{ mac: 'aa:bb:cc:00:00:02', name: 'HP-FnOS', ip: '192.168.31.10', count: 80, tcp: 40, udp: 40 },
				{ mac: 'aa:bb:cc:00:00:03', name: 'iPhone 16', ip: '192.168.31.20', count: 40, tcp: 11, udp: 25 }
			],
			matched: entries.length,
			entries
		})
	};
	const modal = load('connections').createConnectionsModal(root, api, {
		...controls, icon: icons.icon, guessIcon: format.guessDeviceIcon
	});
	modal.open('');
	await new Promise(resolve => setTimeout(resolve, 60));

	const backdrop = root.querySelector('.mf-overlay-backdrop');
	const dialog = root.querySelector('.mf-modal');
	const body = root.querySelector('.mf-cm-body');
	const tableWrap = root.querySelector('.mf-cm-table-wrap');
	const footer = root.querySelector('.mf-cm-footer');
	const rows = root.querySelectorAll('.mf-cm-table tbody tr');
	check(rows.length === 30, 'all 30 connection rows should render');
	check(getComputedStyle(backdrop).touchAction !== 'none', 'backdrop must not block descendant touch scrolling');

	const dialogRect = dialog.getBoundingClientRect();
	const footerRect = footer.getBoundingClientRect();
	check(footerRect.height >= 24 && footerRect.bottom <= dialogRect.bottom + 1, 'footer must stay fully visible inside modal');

	if (${JSON.stringify(mode)} === 'mobile') {
		check(dialog.scrollWidth <= dialog.clientWidth + 1, 'mobile modal must not overflow horizontally');
		check(body.scrollWidth <= body.clientWidth + 1, 'mobile modal body must not overflow horizontally');
		check(getComputedStyle(body).overflowY === 'auto', 'mobile modal body must be vertically scrollable');
		check(body.clientHeight > 120, 'mobile modal body must have usable viewport height');
		check(body.scrollHeight > body.clientHeight + 200, 'mobile modal body must overflow to reveal connection cards');
		body.scrollTop = body.scrollHeight;
		check(body.scrollTop > 100, 'mobile modal body must scroll down cleanly');
		const lastRect = rows[rows.length - 1].getBoundingClientRect();
		const bodyRect = body.getBoundingClientRect();
		check(lastRect.bottom <= bodyRect.bottom + 24 && lastRect.top >= bodyRect.top - 10, 'scrolling mobile body brings last connection card into view');
		check(getComputedStyle(tableWrap).overflowX === 'hidden', 'mobile card list keeps zero horizontal scroll');
	} else {
		check(tableWrap.clientHeight > 150, 'desktop table wrap keeps dedicated scroll viewport');
		check(tableWrap.scrollHeight > tableWrap.clientHeight + 100, 'desktop table wrap overflows for scrolling');
		tableWrap.scrollTop = 200;
		check(tableWrap.scrollTop > 0, 'desktop table wrap scrolls independently');
	}
	document.getElementById('result').textContent = JSON.stringify({ ok: true });
})().catch(error => { document.getElementById('result').textContent = JSON.stringify({ error: error.stack }); });
`;
}

async function runCase(t, mode, windowSize) {
	const directory = mkdtempSync(join(tmpdir(), 'maofan-cm-browser-'));
	const script = fixture(mode);
	const server = createServer((req, res) => {
		if (req.url === '/') {
			res.setHeader('Content-Type', 'text/html; charset=utf-8');
			res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root" class="mf-dashboard"></div><pre id="result">pending</pre><script src="/fixture.js"></script>');
		} else if (req.url === '/fixture.js') {
			res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
			res.end(script);
		} else {
			res.writeHead(404); res.end();
		}
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	t.after(() => { server.close(); server.closeAllConnections(); });
	const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--disable-background-networking', `--window-size=${windowSize}`, '--virtual-time-budget=8000', '--dump-dom',
		`--user-data-dir=${directory}`, `http://127.0.0.1:${server.address().port}/`], { stdio: ['ignore', 'pipe', 'pipe'] });
	t.after(() => {
		if (child.exitCode === null) child.kill();
		rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	});
	let output = '', errors = '';
	child.stdout.setEncoding('utf8'); child.stdout.on('data', text => { output += text; });
	child.stderr.setEncoding('utf8'); child.stderr.on('data', text => { errors += text; });
	const [code] = await once(child, 'exit');
	assert.equal(code, 0, errors);
	const result = output.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];
	assert.equal(result, '{"ok":true}', result || output.slice(-2000));
}

test('Connections monitor modal scrolls cleanly on mobile viewports without clipping footer',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		await runCase(t, 'mobile', '390,740');
	});

test('Connections monitor modal preserves independent table scrolling on desktop viewports',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		await runCase(t, 'desktop', '1280,860');
	});

const themeBase = new URL('../packages/luci-theme-maofan/', import.meta.url);
const bootstrapCss = readFileSync(new URL('htdocs/luci-static/maofan/bootstrap.css', themeBase), 'utf8');
const cascadeBase = new URL('src/cascade/', themeBase);
const cascadeCss = readdirSync(cascadeBase).filter(name => name.endsWith('.css')).sort()
	.map(name => readFileSync(new URL(name, cascadeBase), 'utf8')).join('\n');

test('Theme overlays (#modal_overlay, changelog dialog, mobile menu) scroll cleanly on mobile',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 30000 }, async t => {
		const directory = mkdtempSync(join(tmpdir(), 'maofan-theme-scroll-'));
		const script = `
function check(value, message) { if (!value) throw Error(message); }
try {
	// 1. Native LuCI #modal_overlay with tall content + embedded wide table
	const overlay = document.getElementById('modal_overlay');
	const modal = overlay.querySelector('.modal');
	const wideTable = modal.querySelector('.table');
	check(getComputedStyle(overlay).overflowY === 'auto', '#modal_overlay must scroll vertically');
	check(getComputedStyle(overlay).overflowX === 'hidden', '#modal_overlay must prevent horizontal jitter');
	check(overlay.scrollHeight > overlay.clientHeight + 100, '#modal_overlay should overflow for tall modal');
	overlay.scrollTop = overlay.scrollHeight;
	check(overlay.scrollTop > 100, '#modal_overlay scrolls down cleanly');
	check(getComputedStyle(wideTable).overflowX === 'auto', 'embedded table inside #modal_overlay gets horizontal scroll fallback');
	check(wideTable.scrollWidth > wideTable.clientWidth, 'wide embedded table overflows inside its own scroller');
	check(modal.scrollWidth <= modal.clientWidth + 2, 'modal itself does not overflow horizontally');
	document.body.classList.remove('modal-overlay-active');
	overlay.style.display = 'none';

	// 2. Footer changelog dialog on short mobile screen
	const changelog = document.getElementById('mf-changelog');
	changelog.showModal();
	const clHead = changelog.querySelector('.mf-changelog-head');
	const clBody = changelog.querySelector('.mf-changelog-content');
	check(clHead.getBoundingClientRect().height >= 40, 'changelog header must not collapse');
	check(clBody.scrollHeight > clBody.clientHeight + 100, 'changelog content overflows for scrolling');
	clBody.scrollTop = clBody.scrollHeight;
	check(clBody.scrollTop > 100, 'changelog content scrolls down cleanly');
	changelog.close();

	// 3. Mobile navigation drawer dialog
	const menu = document.getElementById('mf-mobile-menu');
	document.documentElement.classList.add('mf-mobile-menu-open');
	menu.showModal();
	const menuHead = menu.querySelector('.mf-mobile-menu-head');
	const menuNav = menu.querySelector('#topmenu.nav');
	check(menuHead.getBoundingClientRect().height >= 44, 'mobile menu header must not collapse');
	check(menuNav.scrollHeight > menuNav.clientHeight + 100, 'mobile menu nav overflows for scrolling');
	menuNav.scrollTop = menuNav.scrollHeight;
	check(menuNav.scrollTop > 100, 'mobile menu nav scrolls down cleanly');
	menu.close();

	document.getElementById('result').textContent = JSON.stringify({ ok: true });
} catch (error) {
	document.getElementById('result').textContent = JSON.stringify({ error: error.stack });
}
`;
		const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>${bootstrapCss}\n${cascadeCss}</style>
<body class="modal-overlay-active">
<div id="modal_overlay"><div class="modal">
	<h4>无线扫描</h4>
	<div class="table"><div class="tr">${Array.from({ length: 8 }, (_, i) => `<div class="td" style="min-width:120px">列 ${i}</div>`).join('')}</div></div>
	${Array.from({ length: 24 }, (_, i) => `<p>配置项 ${i + 1}</p>`).join('')}
	<div class="right"><button class="btn">关闭</button></div>
</div></div>
<dialog id="mf-changelog" class="mf-changelog">
	<div class="mf-changelog-head"><h2>更新日志</h2><button type="button">关闭</button></div>
	<div class="mf-changelog-content">${Array.from({ length: 30 }, (_, i) => `<p>变更说明条目 ${i + 1}</p>`).join('')}</div>
</dialog>
<header><dialog id="mf-mobile-menu">
	<div class="mf-mobile-menu-head"><strong>导航</strong><button id="mf-mobile-menu-close" type="button">关闭</button></div>
	<ul id="topmenu" class="nav">${Array.from({ length: 25 }, (_, i) => `<li><a href="#">菜单项 ${i + 1}</a></li>`).join('')}</ul>
</dialog></header>
<pre id="result">pending</pre>
<script src="/fixture.js"></script>
</body>`;
		const server = createServer((req, res) => {
			if (req.url === '/') {
				res.setHeader('Content-Type', 'text/html; charset=utf-8');
				res.end(html);
			} else if (req.url === '/fixture.js') {
				res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
				res.end(script);
			} else { res.writeHead(404); res.end(); }
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		t.after(() => { server.close(); server.closeAllConnections(); });
		const child = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
			'--disable-background-networking', '--window-size=420,520', '--virtual-time-budget=8000', '--dump-dom',
			`--user-data-dir=${directory}`, `http://127.0.0.1:${server.address().port}/`], { stdio: ['ignore', 'pipe', 'pipe'] });
		t.after(() => {
			if (child.exitCode === null) child.kill();
			rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		});
		let output = '', errors = '';
		child.stdout.setEncoding('utf8'); child.stdout.on('data', text => { output += text; });
		child.stderr.setEncoding('utf8'); child.stderr.on('data', text => { errors += text; });
		const [code] = await once(child, 'exit');
		assert.equal(code, 0, errors);
		const result = output.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1];
		assert.equal(result, '{"ok":true}', result || output.slice(-2000));
	});
