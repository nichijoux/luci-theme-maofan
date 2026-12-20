import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import core from './core-runtime.mjs';

const defaultUrl = 'https://github.com/nichijoux/luci-theme-maofan/releases/latest';
const oldApi = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
const mirror = 'https://mirror.example.com/latest.json';
const source = readFileSync(new URL(
	'../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/release_updates.js',
	import.meta.url
), 'utf8');

function element(tag, className = '', textContent = '') {
	return {
		tag,
		className,
		textContent,
		children: [],
		style: {},
		classList: {
			set: new Set(),
			add(c) { this.set.add(c); },
			remove(c) { this.set.delete(c); }
		},
		appendChild(child) { this.children.push(child); return child; },
		replaceChildren(...nodes) { this.children = nodes; },
		setAttribute(name, value) { this[name] = value; }
	};
}

function mount(version, fetchImpl, initialStorage = {}, extraHelpers = {}) {
	const store = new Map(Object.entries(initialStorage));
	const toasts = [];
	const localStorage = {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, val) => store.set(key, String(val)),
		removeItem: key => store.delete(key)
	};
	const dom = {
		el: element,
		add(parent, children) {
			children.forEach(child => parent.appendChild(child));
			return parent;
		},
		setText(node, text) { node.textContent = text; },
		setTooltip() {},
		dismissOnBackdrop() {},
		toast(opts) { toasts.push(opts); }
	};
	const baseclass = { extend: value => value };
	const timers = [];
	const mod = new Function(
		'L', 'baseclass', 'core', 'dom', 'localStorage', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'requestAnimationFrame',
		source
	)(
		{ require: async name => {
			assert.equal(name, 'rpc');
			return { declare: params => {
				assert.equal(params.object, 'maofan');
				assert.equal(params.method, 'release_latest');
				return extraHelpers.releaseLatest;
			} };
		} },
		baseclass,
		core,
		dom,
		localStorage,
		fetchImpl,
		function AbortController() {
			this.signal = {};
			this.abort = () => {};
		},
		(fn, ms) => {
			timers.push({ fn, ms, cleared: false });
			return timers.length;
		},
		id => {
			if (timers[id - 1])
				timers[id - 1].cleared = true;
		},
		fn => fn()
	);
	const root = element('div');
	const helpers = Object.assign({
		icon: () => element('svg'),
		lockScroll() {},
		unlockScroll() {},
		copyText: async () => true
	}, extraHelpers);
	const instance = mod.create(root, version, helpers);
	function allNodes() {
		const out = [];
		const walk = n => {
			out.push(n);
			(n.children || []).forEach(walk);
		};
		walk(root);
		return out;
	}
	return { mod, instance, store, timers, root, toasts, allNodes };
}

test('normalizeUpdatePayload parses GitHub releases/latest payload and cleans markdown notes', () => {
	const { mod } = mount('1.4.2-r4', async () => ({ ok: true, json: async () => ({}) }));
	const info = mod.normalizeUpdatePayload({
		tag_name: 'v1.4.3-r1',
		published_at: '2026-12-08T10:20:30Z',
		html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.3-r1',
		body: '### 新功能\n- **关系图** 支持 `IP:端口` 聚合\n* 修复 [IPv6](https://example.com) 归属\n'
	});
	assert.equal(info.version, '1.4.3-r1');
	assert.equal(info.date, '2026-12-08');
	assert.equal(info.release_url, 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.3-r1');
	assert.deepEqual(info.notes, ['新功能', '关系图 支持 IP:端口 聚合', '修复 IPv6 归属']);
});

test('long releases keep every line in a keyboard-scrollable ordered list with separate controls', async () => {
	const lines = Array.from({ length: 32 }, (_, i) => String(i + 1) + '. **修复** ' + i);
	const fixture = mount('1.4.6-r2', async () => ({
		ok: true, json: async () => ({ tag_name: 'v1.4.7', body: lines.join('\n') })
	}));
	await fixture.instance.checkNow({ url: mirror });
	fixture.instance.openLatest();
	const modal = fixture.allNodes().find(n => n.className === 'mf-modal mf-update-modal');
	const list = fixture.allNodes().find(n => n.className === 'mf-upd-notes');
	assert.deepEqual(modal.children.map(n => n.className), ['mf-modal-head', 'mf-upd-body', 'mf-upd-foot']);
	assert.equal(list.tag, 'ol');
	assert.equal(list.tabIndex, 0);
	assert.equal(list.children.length, 32);
	assert.equal(list.children[31].textContent, '修复 31');
	list.scrollTop = 180;
	fixture.instance.close();
	fixture.instance.openLatest();
	assert.equal(list.scrollTop, 0);
});

test('checkNow detects a newer JSON release, bypasses 24h cache and clears dismissed flag', async () => {
	const calls = [];
	const url = mirror;
	const { instance, store } = mount('1.4.2-r4', async (reqUrl, opts) => {
		calls.push({ reqUrl, opts });
		return {
			ok: true,
			status: 200,
			json: async () => ({
				tag_name: 'v1.4.2-r5',
				published_at: '2026-12-09T01:02:03Z',
				html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.2-r5',
				body: '- 优化实时连接监控关系图'
			})
		};
	}, {
		'maofan-update-dismissed': '1.4.2-r5',
		'maofan-update-cache': JSON.stringify({ url, ts: Date.now(), info: { version: '1.4.2-r4' } })
	});

	const res = await instance.checkNow({ url });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].opts.headers.Accept, 'application/json');
	assert.equal(res.status, 'update');
	assert.equal(res.latest, '1.4.2-r5');
	assert.equal(instance.trigger.style.display, '');
	assert.equal(instance.trigger.textContent, '新版本 v1.4.2-r5 ↑');
	assert.equal(store.has('maofan-update-dismissed'), false);

	instance.syncEnabled(false);
	assert.equal(instance.trigger.style.display, 'none');
});

test('checkNow reports up-to-date and formats HTTP 404 / rate-limit / network errors cleanly', async () => {
	const url = mirror;
	const upToDate = mount('1.4.2-r4', async () => ({
		ok: true,
		status: 200,
		json: async () => ({
			tag_name: 'v1.4.2-r4',
			published_at: '2026-12-07T00:00:00Z',
			html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.2-r4'
		})
	}));
	const latestRes = await upToDate.instance.checkNow({ url });
	assert.equal(latestRes.status, 'latest');
	assert.equal(latestRes.latest, '1.4.2-r4');
	assert.equal(upToDate.instance.trigger.style.display, 'none');

	const notFound = mount('1.4.2-r4', async () => ({ ok: false, status: 404 }));
	const err404 = await notFound.instance.checkNow({ url });
	assert.equal(err404.status, 'error');
	assert.match(err404.message, /暂未发布/);
	assert.equal(err404.releaseUrl, 'https://github.com/nichijoux/luci-theme-maofan/releases');

	const rateLimited = mount('1.4.2-r4', async () => ({ ok: false, status: 403 }));
	const err403 = await rateLimited.instance.checkNow({ url });
	assert.equal(err403.status, 'error');
	assert.match(err403.message, /403/);
	const limited = mount('1.4.2-r4', async () => ({ ok: false, status: 429 }));
	assert.match((await limited.instance.checkNow({ url })).message, /频率受限/);

	const offline = mount('1.4.2-r4', async () => { throw new Error('network down'); });
	const errNet = await offline.instance.checkNow({ url });
	assert.equal(errNet.status, 'error');
	assert.match(errNet.message, /无法连接更新源/);
});

test('legacy upstream update URLs automatically redirect to nichijoux repository releases', async () => {
	const expectedUrl = defaultUrl;
	const fetched = [];
	let calls = 0;
	const { mod, instance } = mount('1.4.5-r1', async url => { fetched.push(url); }, {
		'maofan-update-cache': JSON.stringify({ url: oldApi, ts: Date.now(), info: { version: '9.9.9' } })
	}, { releaseLatest: async () => { calls++; return { tag_name: 'v1.4.6' }; } });

	for (const legacy of [
		'',
		'invalid-url', oldApi, oldApi + '/', defaultUrl,
		'https://mao.fan/openwrt/theme/latest.json',
		'https://api.github.com/repos/huladabang/luci-theme-maofan/releases/latest',
		'https://github.com/huladabang/luci-theme-maofan/releases/latest'
	]) {
		assert.equal(mod.resolveUpdateUrl(legacy), expectedUrl, legacy);
	}
	assert.equal(
		mod.resolveUpdateUrl('https://mirror.example.com/nichijoux/luci-theme-maofan/latest.json'),
		'https://mirror.example.com/nichijoux/luci-theme-maofan/latest.json'
	);

	const res = await instance.checkNow({ url: 'https://mao.fan/openwrt/theme/latest.json' });
	assert.deepEqual(fetched, []);
	assert.equal(calls, 1);
	assert.equal(res.status, 'update');
	assert.equal(res.latest, '1.4.6');
	assert.equal(res.releaseUrl, 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.6');
});

test('auto-update starts backend task, tolerates transient install poll errors, clears cache and reloads', async () => {
	const url = mirror;
	const startedTargets = [];
	let reloaded = 0;
	const statusQueue = [
		async () => ({ running: true, state: 'downloading', progress: 45, step: '正在下载 luci-theme-maofan (2/3)…', target_version: '1.4.7-r1' }),
		async () => ({ running: true, state: 'installing', progress: 85, step: '正在通过 opkg 安装更新…', target_version: '1.4.7-r1' }),
		async () => { throw new Error('rpcd reloading'); },
		async () => ({ running: false, state: 'done', progress: 100, step: '更新完成，请刷新页面生效', target_version: '1.4.7-r1', verified: true, log: '[MaoFan] 已成功更新至 v1.4.7-r1' })
	];
	const fixture = mount('1.4.6-r2', async () => ({
		ok: true,
		status: 200,
		json: async () => ({
			tag_name: 'v1.4.7-r1',
			published_at: '2026-12-10T00:00:00Z',
			html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.7-r1',
			body: '- 支持一键自动下载更新'
		})
	}), {}, {
		updateStart: async target => {
			startedTargets.push(target);
			return { started: true };
		},
		updateStatus: async () => statusQueue.shift()(),
		reload: () => { reloaded++; }
	});

	await fixture.instance.checkNow({ url });
	assert.equal(fixture.store.has('maofan-update-cache'), true);
	fixture.instance.openLatest(false);

	const nodes = fixture.allNodes();
	const installBtn = nodes.find(n => n.tag === 'button' && n.textContent === '立即下载并更新');
	const reloadBtn = nodes.find(n => n.tag === 'button' && n.textContent === '立即刷新页面');
	const progressBox = nodes.find(n => n.className.startsWith('mf-upd-progress'));
	const progressText = nodes.find(n => n.className === 'mf-upd-progress-text');
	const resultText = nodes.find(n => n.className === 'mf-upd-result');
	const logToggle = nodes.find(n => n.className === 'mf-upd-log-toggle');
	const logPre = nodes.find(n => n.className === 'mf-upd-log');

	assert.ok(installBtn);
	assert.equal(installBtn.style.display, '');
	assert.equal(reloadBtn.style.display, 'none');

	await fixture.instance.startUpdate();
	assert.deepEqual(startedTargets, ['1.4.7-r1']);
	assert.equal(fixture.instance.isUpdating(), true);
	assert.equal(installBtn.disabled, true);

	async function runNextTimer() {
		const entry = fixture.timers.find(t => !t.cleared && !t.ran);
		assert.ok(entry, 'expected scheduled poll timer');
		entry.ran = true;
		entry.fn();
		await new Promise(r => setImmediate(r));
	}

	await runNextTimer(); // downloading 45%
	assert.equal(fixture.instance.trigger.textContent, '正在更新 45%…');
	assert.equal(progressBox.style.display, '');

	await runNextTimer(); // installing 85%
	assert.match(progressText.textContent, /opkg/);

	await runNextTimer(); // transient rpcd reload failure -> must keep polling
	assert.equal(fixture.instance.isUpdating(), true);
	assert.match(progressText.textContent, /重载服务/);

	await runNextTimer(); // done 100%
	assert.equal(fixture.instance.isUpdating(), false);
	assert.match(progressBox.className, /is-ok/);
	assert.match(resultText.textContent, /SHA-256/);
	assert.equal(reloadBtn.style.display, '');
	assert.equal(installBtn.style.display, 'none');
	assert.equal(fixture.store.has('maofan-update-cache'), false);
	assert.equal(logToggle.style.display, '');
	assert.equal(logPre.style.display, 'none');
	logToggle.onclick();
	assert.equal(logPre.style.display, '');
	assert.match(logPre.textContent, /1\.4\.7-r1/);

	reloadBtn.onclick();
	assert.equal(reloaded, 1);
});

test('auto-update reports permission/runtime errors, allows retry, and notifies via toast when modal is closed', async () => {
	const fixture = mount('1.4.6-r2', async () => ({
		ok: true,
		status: 200,
		json: async () => ({ tag_name: 'v1.4.7-r1', html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.7-r1' })
	}), {}, {
		updateStart: async () => { throw new Error('Access denied'); },
		updateStatus: async () => ({ running: false, state: 'idle' })
	});

	await fixture.instance.checkNow({ url: mirror });
	const ok = await fixture.instance.startUpdate();
	assert.equal(ok, false);
	assert.equal(fixture.instance.isUpdating(), false);
	assert.equal(fixture.toasts.length, 1);
	assert.equal(fixture.toasts[0].tone, 'danger');
	assert.match(fixture.toasts[0].message, /无自动更新权限/);

	const nodes = fixture.allNodes();
	const retryBtn = nodes.find(n => n.tag === 'button' && n.textContent === '重试更新');
	assert.ok(retryBtn);
	assert.equal(retryBtn.disabled, false);
});

test('syncRunning attaches to an already-running background update from snapshot', async () => {
	let statusCalls = 0;
	const fixture = mount('1.4.6-r2', async () => ({ ok: true, status: 200, json: async () => ({}) }), {}, {
		updateStart: async () => ({ started: true }),
		updateStatus: async () => {
			statusCalls++;
			return { running: true, state: 'downloading', progress: 60, step: '正在下载…', target_version: '1.4.7-r1' };
		}
	});
	fixture.instance.syncRunning(true);
	await new Promise(r => setImmediate(r));
	assert.equal(statusCalls, 1);
	assert.equal(fixture.instance.isUpdating(), true);
	assert.equal(fixture.instance.trigger.style.display, '');
	assert.equal(fixture.instance.trigger.textContent, '正在更新 60%…');
	fixture.instance.destroy();
});

test('official lookup merges automatic, theme and manual requests without browser API calls', async () => {
	let calls = 0, external = 0;
	const f = mount('1.4.6-r2', async () => { external++; }, {}, {
		releaseLatest: async () => { calls++; return { tag_name: 'v1.5.0', html_url: 'https://invalid.test/' }; }
	});
	f.instance.check({ enabled: true });
	const delayed = f.timers.find(timer => timer.ms === 1500);
	const results = await Promise.all([f.instance.checkNow({}), f.mod.lookup(oldApi, true), f.instance.checkNow({})]);
	delayed.fn();
	assert.equal(results[0].latest, '1.5.0');
	assert.equal(results[1].release_url, 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.5.0');
	assert.equal(results[2].status, 'update');
	await f.instance.checkNow({});
	assert.equal(calls, 1);
	const cached = JSON.parse(f.store.get('maofan-update-cache'));
	cached.ts -= 65000;
	cached.info.notes = ['保留更新说明'];
	f.store.set('maofan-update-cache', JSON.stringify(cached));
	await f.mod.lookup(defaultUrl, false);
	assert.equal(calls, 1);
	const fresh = await f.instance.checkNow({});
	assert.equal(calls, 2);
	assert.deepEqual(fresh.info.notes, ['保留更新说明']);
	assert.equal(external, 0);
});

test('a failed probe reports cached version without declaring it current or trying the API', async () => {
	let external = 0;
	const f = mount('1.4.6', () => { external++; }, {
		'maofan-update-cache': JSON.stringify({ url: defaultUrl, ts: Date.now() - 90000, checked: true, info: { version: '1.4.6' } })
	}, { releaseLatest: async () => ({ tag_name: 'v1.7.0-rc1' }) });
	const result = await f.instance.checkNow({});
	assert.equal(result.status, 'error');
	assert.match(result.message, /上次检查为 v1.4.6/);
	assert.equal(external, 0);
});

test('disabling automatic checks cancels the pending scheduled probe', async () => {
	let calls = 0;
	const f = mount('1.4.6', null, {}, { releaseLatest: async () => { calls++; return { tag_name: 'v1.5.0' }; } });
	f.instance.check({ enabled: true });
	f.instance.syncEnabled(false);
	f.timers.find(t => t.ms === 1500).fn();
	await new Promise(r => setImmediate(r));
	assert.equal(calls, 0);
});

test('details request only the exact tagged changelog, cache notes and ignore other releases', async () => {
	const urls = [];
	const f = mount('1.4.5', async url => {
		urls.push(url);
		return { ok: true, text: async () => '# CHANGELOG\n## 未发布\n- 不显示\n## v1.4.6-r2（2026-12-09）\n- **修复** 更新检查\n---\n## v1.4.6\n- 以前的版本' };
	}, {}, { releaseLatest: async () => ({ tag_name: 'v1.4.6-r2' }) });
	await f.instance.checkNow({});
	assert.deepEqual(urls, []);
	f.instance.openLatest();
	await new Promise(r => setImmediate(r));
	assert.deepEqual(urls, ['https://raw.githubusercontent.com/nichijoux/luci-theme-maofan/v1.4.6-r2/CHANGELOG.md']);
	const list = f.allNodes().find(n => n.className === 'mf-upd-notes');
	assert.deepEqual(list.children.map(n => n.textContent), ['修复 更新检查']);
	assert.equal(JSON.parse(f.store.get('maofan-update-cache')).info.date, '2026-12-09');
	f.instance.close();
	f.instance.openLatest();
	assert.equal(urls.length, 1);
});
