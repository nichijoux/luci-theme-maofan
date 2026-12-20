import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { openBrowser, removeProfileDir } from './browser-runtime.mjs';

const browser = process.env.MAOFAN_TEST_BROWSER;
const base = new URL('../packages/', import.meta.url);
const read = name => readFileSync(new URL(name, base), 'utf8');
function styles(dir) {
	return readdirSync(new URL(dir, base)).filter(name => name.endsWith('.css')).sort()
		.map(name => read(dir + name)).join('\n').replace('@import url("bootstrap.css");', '');
}

// Page.navigate can resolve while Chrome still exposes the previous document.
// Poll from Node so navigation cannot discard a pending in-page timer.
async function waitForFixture(session, expression) {
	for (let attempt = 0; attempt < 150; attempt++) {
		try {
			if (await session.evaluate(expression)) return;
		} catch (err) {
			if (!/context.*destroyed|Cannot find context/i.test(err.message)) throw err;
		}
		await new Promise(resolve => setTimeout(resolve, 20));
	}
	assert.fail('Release fixture did not become ready: ' + expression);
}

test('long release notes scroll independently of fixed actions in desktop and short mobile viewports',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 60000 }, async t => {
		const fixture = mkdtempSync(join(tmpdir(), 'maofan-updates-'));
		t.after(() => removeProfileDir(fixture));
		const css = [read('luci-theme-maofan/htdocs/luci-static/maofan/bootstrap.css'),
			styles('luci-theme-maofan/src/cascade/'), styles('luci-app-maofan/src/dashboard/')].join('\n');
		const scripts = ['dom', 'core', 'release_updates'].map(name =>
			'const ' + name + ' = (function(){\n' + read('luci-app-maofan/htdocs/luci-static/resources/maofan/' + name + '.js') + '\n})();');
		const page = join(fixture, 'release.html');
		writeFileSync(page, `<!doctype html><html lang="zh-cn" data-darkmode="false"><head>
			<meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="UTF-8">
			<style>${css}</style></head><body><div id="maincontent"><div class="mf-dashboard"></div></div>
			<script>
			const baseclass = { extend: value => value };
			${scripts.join('\n')}
			const notes = ['支持多 LAN 网桥、访客网络和 IoT 设备。', '优化网关检测和硬件温度显示。'];
			while (notes.length < 42) notes.push('修复多 WAN 环境下网关延迟长时间显示检测中的问题。');
			notes[19] = 'x'.repeat(240);
			window.fetch = async () => ({ ok: true, json: async () => ({ version: '1.4.7', date: '2026-12-20', notes }) });
			window.updates = release_updates.create(document.querySelector('.mf-dashboard'), '1.4.6-r2', {
				icon: () => dom.el('span', '', '×'), lockScroll() {}, unlockScroll() {},
				updateStart: async () => ({ started: true }),
				updateStatus: async () => ({ state: 'done', progress: 100, verified: true,
					target_version: '1.4.7', log: '正在校验安装包 ' + 'x'.repeat(2000) })
			});
			window.opened = updates.checkNow({url:'https://mirror.example.com/latest.json'}).then(() => updates.openLatest());
			</script></body></html>`);
		for (const [width, height] of [[1024, 720], [320, 568], [640, 320]]) {
			const session = await openBrowser({ browser, width, height, mobile: width < 720,
				profile: join(fixture, 'profile-' + width), url: pathToFileURL(page).href });
			try {
				await waitForFixture(session, '!!window.opened && !!document.documentElement');
				await session.evaluate(`(async () => {
					await window.opened;
					document.documentElement.dataset.darkmode = String(innerWidth === 320);
					await new Promise(r => setTimeout(r, 300));
				})()`);
				if (process.env.MAOFAN_TEST_SCREENSHOTS)
					writeFileSync(join(process.env.MAOFAN_TEST_SCREENSHOTS, 'release-' + width + '.png'), await session.screenshot());
				const result = await session.evaluate(`(() => {
					const box = document.querySelector('.mf-update-modal');
					const list = box.querySelector('ol'), body = box.querySelector('.mf-upd-body');
					const head = box.firstElementChild, foot = box.lastElementChild;
					const top = head.getBoundingClientRect().top, bottom = foot.getBoundingClientRect().bottom;
					list.focus();
					list.scrollTop = list.scrollHeight;
					body.scrollTop = body.scrollHeight;
					return {
						fixed: head.getBoundingClientRect().top === top && foot.getBoundingClientRect().bottom === bottom,
						inView: top >= 0 && bottom <= innerHeight && box.getBoundingClientRect().right <= innerWidth,
						fits: [box, list, body, foot].every(el => el.scrollWidth <= el.clientWidth + 1)
							&& body.scrollHeight <= body.clientHeight + 1,
						scrollable: list.scrollTop > 0 && list.clientHeight > 0 && list.clientHeight <= 220,
						focusable: document.activeElement === list, count: list.children.length,
						numbering: getComputedStyle(list.firstElementChild).listStyleType
					};
				})()`);
				assert.deepEqual(result, { fixed: true, inView: true, fits: true, scrollable: true,
					focusable: true, count: 42, numbering: 'decimal' }, width + '×' + height);
				const logged = await session.evaluate(`(async () => {
					await updates.startUpdate();
					const box = document.querySelector('.mf-update-modal');
					const toggle = box.querySelector('.mf-upd-log-toggle');
					for (let i = 0; i < 40 && toggle.style.display === 'none'; i++)
						await new Promise(r => setTimeout(r, 50));
					toggle.click();
					const log = box.querySelector('.mf-upd-log');
					const foot = box.querySelector('.mf-upd-foot');
					log.focus();
					log.scrollTop = log.scrollHeight;
					box.querySelector('.mf-upd-body').scrollTop = 10000;
					return toggle.getAttribute('aria-expanded') === 'true' && log.scrollTop > 0 &&
						log.scrollWidth <= log.clientWidth + 1 && log.clientHeight <= 150 &&
						foot.getBoundingClientRect().bottom <= innerHeight && foot.innerText.includes('立即刷新页面');
				})()`);
				assert.ok(logged, 'expanded installation log at width ' + width);
			} finally {
				await session.close();
			}
		}
	});

test('footer shares dashboard release probes and checks a standalone theme without the REST API',
	{ skip: !browser && 'Set MAOFAN_TEST_BROWSER for native browser tests', timeout: 60000 }, async t => {
		const fixture = mkdtempSync(join(tmpdir(), 'maofan-footer-update-'));
		t.after(() => removeProfileDir(fixture));
		const page = join(fixture, 'index.html');
		writeFileSync(page, `<!doctype html><meta charset="utf-8">
			<button id="mf-changelog-trigger"></button>
			<dialog id="mf-changelog" data-version="1.4.6-r2" data-release-client="1"
				data-update-url="https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest">
				<button id="mf-changelog-check"></button><div id="mf-changelog-update"></div>
			</dialog><script>
			const baseclass = { extend: x => x }, dom = {}, core = {};
			const release = (function(){ ${read('luci-app-maofan/htdocs/luci-static/resources/maofan/release_updates.js')} })();
			const calls = [];
			function bindBackdropDismiss() {}
			window.fetch = async url => { calls.push(url); throw Error('unexpected browser fetch'); };
			window.L = { require: async name => {
				if (name === 'maofan.release_updates') return release;
				if (name === 'rpc') return { declare: opts => async () => {
					if (opts.method === 'access') return false;
					calls.push(opts.method);
					return {tag_name:'v1.5.0'};
				} };
				if (name === 'fs') return { exec: async (path, args) => {
					calls.push([path, args.at(-1)]);
					return {code:0,stdout:'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.5.1'};
				} };
			} };
			${read('luci-theme-maofan/src/theme/changelog.js')}
			mountThemeChangelog();
			window.verify = async function() {
				const btn = document.getElementById('mf-changelog-check');
				const box = document.getElementById('mf-changelog-update');
				async function click() {
					btn.click();
					for (let n = 0; n < 50 && btn.disabled; n++) await new Promise(r => setTimeout(r, 10));
					return box.textContent;
				}
				const first = await click();
				const shared = await release.lookup('', true);
				document.getElementById('mf-changelog').dataset.releaseClient = '0';
				const second = await click();
				await click();
				return {first, second, shared:shared.version, calls};
			};
			</script>`);
		const session = await openBrowser({ browser, width: 960, height: 600,
			profile: join(fixture, 'chrome'), url: pathToFileURL(page).href });
		try {
			await waitForFixture(session, 'typeof window.verify === "function"');
			const result = await session.evaluate('window.verify()');
			assert.match(result.first, /发现新版本 v1\.5\.0/);
			assert.match(result.second, /发现新版本 v1\.5\.1/);
			assert.equal(result.shared, '1.5.0');
			assert.deepEqual(result.calls, ['release_latest', ['/usr/bin/curl', 'https://github.com/nichijoux/luci-theme-maofan/releases/latest']]);
		} finally {
			await session.close();
		}
	});
