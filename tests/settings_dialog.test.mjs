import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL(
	'../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/settings_dialog.js',
	import.meta.url
), 'utf8');

function element(tag, className = '', textContent = '') {
	return {
		tag, className, textContent, children: [], style: {},
		classList: { add() {}, remove() {} },
		appendChild(child) { this.children.push(child); },
		setAttribute() {}
	};
}

function mount(response, extraHelpers = {}) {
	const root = element('div');
	const dom = {
		el: element,
		add(parent, children) {
			children.forEach(child => parent.appendChild(child));
			return parent;
		},
		setText(node, text) { node.textContent = text; },
		dismissOnBackdrop() {}
	};
	const baseclass = { extend: value => value };
	const dialog = new Function('baseclass', 'dom', 'document', 'requestAnimationFrame', 'setTimeout', source)(
		baseclass, dom, { createElement: element }, callback => callback(), () => {}
	);
	const selects = new Map();
	const helpers = Object.assign({
		icon: () => element('svg'),
		createSelect({ ariaLabel }) {
			const select = {
				el: element('select'),
				setOptions(options, value) {
					assert.ok(options.some(option => option[0] === value));
					this.value = value;
				}
			};
			selects.set(ariaLabel, select);
			return select;
		},
		lockScroll() {},
		unlockScroll() {},
		closeSelects() {},
		formatWanProto: value => value
	}, extraHelpers);
	const requests = [];
	const applied = [];
	const view = dialog.create(root, async settings => {
		requests.push(settings);
		return response;
	}, helpers, settings => applied.push(settings));
	const nodes = [];
	function collect(node) {
		nodes.push(node);
		node.children.forEach(collect);
	}
	collect(root);
	return {
		view, selects, requests, applied, nodes,
		save: nodes.find(node => node.tag === 'button' && node.textContent === '保存并应用'),
		checkUpdateBtn: nodes.find(node => node.tag === 'button' && node.textContent === '检查更新'),
		updateStatus: nodes.find(node => node.className === 'mf-set-update-status'),
		feedback: nodes.find(node => node.className === 'mf-set-msg')
	};
}

test('saving a different setting preserves the configured custom wallpaper', async () => {
	const saved = { wallpaper_mode: 'custom', temp_layout: 'stack' };
	const fixture = mount({ ok: true, settings: saved });
	fixture.view.open({ wallpaper_mode: 'custom', temp_layout: 'grid' });
	fixture.selects.get('温度显示方式').value = 'stack';
	await fixture.save.onclick();
	assert.equal(fixture.requests[0].wallpaper_mode, 'custom');
	assert.equal(fixture.requests[0].temp_layout, 'stack');
	assert.deepEqual(fixture.applied, [saved]);
	assert.match(fixture.feedback.className, /is-ok/);
});

test('OUI checkbox persists explicit opt-in and false independently of other settings', async () => {
	for (const enabled of [true, false]) {
		const saved = { oui_icons: enabled };
		const fixture = mount({ ok: true, settings: saved });
		fixture.view.open({ oui_icons: !enabled });
		const check = fixture.nodes.find(node => node.tag === 'span' && node.textContent.startsWith('使用系统 OUI'));
		const label = fixture.nodes.find(node => node.children.includes(check));
		assert.equal(label.children[0].checked, !enabled);
		label.children[0].checked = enabled;
		await fixture.save.onclick();
		assert.equal(fixture.requests[0].oui_icons, enabled);
		assert.deepEqual(fixture.applied, [saved]);
	}
	const fixture = mount({ ok: true, settings: {} });
	fixture.view.open({});
	await fixture.save.onclick();
	assert.equal(fixture.requests[0].oui_icons, false, 'missing preference must not opt in');
});

test('a pending save applies globally without closing or relabelling a reopened dialog', async () => {
	let resolve;
	const fixture = mount(new Promise(done => { resolve = done; }));
	fixture.view.open({ brand_title: 'Office' });
	const pending = fixture.save.onclick();
	fixture.view.close();
	fixture.view.open({ brand_title: 'Home' });
	resolve({ ok: true, settings: { brand_title: 'Office' } });
	await pending;
	assert.deepEqual(fixture.applied, [{ brand_title: 'Office' }]);
	assert.equal(fixture.feedback.style.display, 'none');
	assert.equal(fixture.save.disabled, false);
	assert.equal(fixture.view.isOpen(), true);
});

test('ubus errors and invalid replies never apply settings', async () => {
	for (const response of [6, {}, { ok: false, error: '拒绝写入' }]) {
		const fixture = mount(response);
		fixture.view.open({ wallpaper_mode: 'local' });
		await fixture.save.onclick();
		assert.deepEqual(fixture.applied, []);
		assert.match(fixture.feedback.className, /is-err/);
		assert.match(fixture.feedback.textContent, /^保存失败/);
		assert.equal(fixture.save.disabled, false);
	}
});

test('manual update check button shows latest, available update, and error states', async () => {
	let opened = 0;
	let started = 0;
	let result = { status: 'latest', current: '1.4.2-r4', latest: '1.4.2-r4', releaseUrl: 'https://github.com/nichijoux/luci-theme-maofan/releases' };
	const fixture = mount({ ok: true, settings: {} }, {
		version: '1.4.2-r4',
		checkUpdate: async () => result,
		openUpdate: () => { opened++; },
		startUpdate: () => { started++; }
	});
	fixture.view.open({});
	assert.equal(fixture.updateStatus.style.display, 'none');

	await fixture.checkUpdateBtn.onclick();
	assert.match(fixture.updateStatus.className, /is-ok/);
	assert.equal(fixture.updateStatus.children[0].textContent, '当前已是最新版本（v1.4.2-r4）');
	assert.equal(fixture.checkUpdateBtn.disabled, false);

	result = {
		status: 'update',
		current: '1.4.2-r4',
		latest: '1.4.3-r1',
		info: { date: '2026-12-08' },
		releaseUrl: 'https://github.com/nichijoux/luci-theme-maofan/releases/tag/v1.4.3-r1'
	};
	await fixture.checkUpdateBtn.onclick();
	assert.match(fixture.updateStatus.className, /is-info/);
	assert.equal(fixture.updateStatus.children[0].textContent, '发现新版本 v1.4.3-r1（2026-12-08）');
	const autoBtn = fixture.updateStatus.children[1].children.find(n => n.tag === 'button' && n.textContent === '自动更新');
	const detailBtn = fixture.updateStatus.children[1].children.find(n => n.tag === 'button' && n.textContent === '查看说明');
	assert.ok(autoBtn);
	assert.ok(detailBtn);
	autoBtn.onclick();
	assert.equal(started, 1);
	detailBtn.onclick();
	assert.equal(opened, 1);

	result = { status: 'error', message: '连接 GitHub 超时', releaseUrl: 'https://github.com/nichijoux/luci-theme-maofan/releases' };
	await fixture.checkUpdateBtn.onclick();
	assert.match(fixture.updateStatus.className, /is-err/);
	assert.equal(fixture.updateStatus.children[0].textContent, '检查失败：连接 GitHub 超时');
});
