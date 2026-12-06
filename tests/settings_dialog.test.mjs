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

function mount(response) {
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
	const helpers = {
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
	};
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
		view, selects, requests, applied,
		save: nodes.find(node => node.tag === 'button' && node.textContent === '保存并应用'),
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
