import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import core from './core-runtime.mjs';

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

function mount(version, fetchImpl, initialStorage = {}) {
	const store = new Map(Object.entries(initialStorage));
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
		dismissOnBackdrop() {}
	};
	const baseclass = { extend: value => value };
	const timers = [];
	const mod = new Function(
		'baseclass', 'core', 'dom', 'localStorage', 'fetch', 'AbortController', 'setTimeout', 'clearTimeout', 'requestAnimationFrame',
		source
	)(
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
			timers.push({ fn, ms });
			return timers.length;
		},
		() => {},
		fn => fn()
	);
	const root = element('div');
	const helpers = {
		icon: () => element('svg'),
		lockScroll() {},
		unlockScroll() {},
		copyText: async () => true
	};
	const instance = mod.create(root, version, helpers);
	return { mod, instance, store, timers, root };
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
	await fixture.instance.checkNow({});
	fixture.instance.openLatest();
	const modal = fixture.root.children[0].children[0];
	const list = modal.children[1].children.find(n => n.className === 'mf-upd-notes');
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

test('checkNow detects newer GitHub release, bypasses 24h cache and clears dismissed flag', async () => {
	const calls = [];
	const url = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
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
	assert.equal(calls[0].opts.headers.Accept, 'application/vnd.github+json');
	assert.equal(res.status, 'update');
	assert.equal(res.latest, '1.4.2-r5');
	assert.equal(instance.trigger.style.display, '');
	assert.equal(instance.trigger.textContent, '新版本 v1.4.2-r5 ↑');
	assert.equal(store.has('maofan-update-dismissed'), false);

	instance.syncEnabled(false);
	assert.equal(instance.trigger.style.display, 'none');
});

test('checkNow reports up-to-date and formats HTTP 404 / rate-limit / network errors cleanly', async () => {
	const url = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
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
	assert.match(err403.message, /频率受限/);

	const offline = mount('1.4.2-r4', async () => { throw new Error('network down'); });
	const errNet = await offline.instance.checkNow({ url });
	assert.equal(errNet.status, 'error');
	assert.match(errNet.message, /无法连接 GitHub/);
});

test('legacy upstream update URLs automatically redirect to nichijoux repository releases', async () => {
	const expectedUrl = 'https://api.github.com/repos/nichijoux/luci-theme-maofan/releases/latest';
	const fetched = [];
	const { mod, instance } = mount('1.4.5-r1', async reqUrl => {
		fetched.push(reqUrl);
		return {
			ok: true,
			status: 200,
			json: async () => ({
				tag_name: 'v1.4.6',
				published_at: '2026-12-09T00:00:00Z',
				html_url: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.6'
			})
		};
	}, {
		'maofan-update-cache': JSON.stringify({
			url: 'https://mao.fan/openwrt/theme/latest.json',
			ts: Date.now(),
			info: { version: '9.9.9' }
		})
	});

	for (const legacy of [
		'',
		'invalid-url',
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
	assert.deepEqual(fetched, [expectedUrl]);
	assert.equal(res.status, 'update');
	assert.equal(res.latest, '1.4.6');
	assert.equal(res.releaseUrl, 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.6');
});
