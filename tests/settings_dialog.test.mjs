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
		view, selects, requests, applied, nodes,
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

test('OUI preference defaults on, reports availability and saves both toggle states', async () => {
	for (const available of [true, false]) {
		const fixture = mount({ ok: true, settings: { oui_icons: false } });
		fixture.view.open({ oui_available: available });
		const row = fixture.nodes.find(node => node.tag === 'label' &&
			node.children.some(child => child.textContent === '优先显示系统 OUI 品牌图标'));
		const checkbox = row.children[0];
		assert.equal(checkbox.type, 'checkbox');
		assert.equal(checkbox.checked, true);
		const hint = fixture.nodes.find(node => node.className === 'mf-set-hint' &&
			/系统 OUI|\/www\/luci-static\/resources\/oui\//.test(node.textContent));
		assert.match(hint.textContent, available ? /已检测到系统 OUI/ : /未检测到 \/www\/luci-static\/resources\/oui\/，将自动使用内置品类图标/);
		checkbox.checked = false;
		await fixture.save.onclick();
		assert.equal(fixture.requests[0].oui_icons, false);
		fixture.view.open({ oui_icons: false, oui_available: available });
		assert.equal(checkbox.checked, false);
		checkbox.checked = true;
		await fixture.save.onclick();
		assert.equal(fixture.requests[1].oui_icons, true);
	}
});

test('upstream hostname inheritance defaults on, toggles DNS input and submits both settings', async () => {
	const fixture = mount({ ok: true, settings: { upstream_names: true, upstream_dns: '192.168.1.1' } });
	fixture.view.open({ upstream_active: true, upstream_server_auto: '192.168.1.1' });
	const row = fixture.nodes.find(node => node.tag === 'label' &&
		node.children.some(child => child.textContent === '旁路由模式下自动继承上游设备名称'));
	const checkbox = row.children[0];
	const dnsInput = fixture.nodes.find(node => node.tag === 'input' &&
		/上游 DHCP/.test(node.placeholder || ''));
	const hint = fixture.nodes.find(node => node.className === 'mf-set-hint' &&
		/192\.168\.1\.1/.test(node.textContent));
	assert.equal(checkbox.checked, true);
	assert.equal(dnsInput.style.display, '');
	assert.ok(hint);

	dnsInput.value = ' 192.168.1.254:53 ';
	await fixture.save.onclick();
	assert.equal(fixture.requests[0].upstream_names, true);
	assert.equal(fixture.requests[0].upstream_dns, '192.168.1.254:53');

	checkbox.checked = false;
	checkbox.onchange();
	assert.equal(dnsInput.style.display, 'none');
	await fixture.save.onclick();
	assert.equal(fixture.requests[1].upstream_names, false);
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
