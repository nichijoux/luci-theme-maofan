import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const guideSource = readFileSync(`${root}/packages/luci-theme-maofan/src/theme/guide.js`, 'utf8');
const shellCss = readFileSync(`${root}/packages/luci-theme-maofan/src/cascade/01-shell.css`, 'utf8');

function makeElement({ id = '', href = '', text = '', visible = true, parent = null } = {}) {
	const listeners = {};
	const attributes = { href, 'data-media': '/luci-static/maofan' };
	return {
		id, href, textContent: text, parentElement: parent, disabled: false,
		getAttribute(name) { return attributes[name] ?? null; },
		setAttribute(name, value) { attributes[name] = String(value); },
		removeAttribute(name) { delete attributes[name]; },
		getClientRects() { return visible ? [{}] : []; },
		addEventListener(name, callback) { listeners[name] = callback; },
		focus() {},
		click() { listeners.click?.({ currentTarget: this }); },
		closest(selector) { return selector === '#topmenu > li' ? parent : null; },
		querySelector(selector) { return selector === ':scope > a[data-mf-nav]' ? this.branchLink : null; },
		listeners
	};
}

function guideFixture() {
	const nav = { id: 'topmenu' };
	const trigger = makeElement({ id: 'mf-guide-trigger' });
	const menuToggle = makeElement({ id: 'mf-menu-toggle', visible: false });
	const settings = makeElement({ id: 'mf-settings-trigger' });
	const branches = {};
	const links = [];
	for (const [name, label, route] of [
		['network', '网络', '/cgi-bin/luci/admin/network/network'],
		['status', '状态', '/cgi-bin/luci/admin/status/iptables'],
		['system', '系统', '/cgi-bin/luci/admin/system/admin']
	]) {
		const branch = { parentElement: nav };
		const parentLink = makeElement({ href: '#', text: label, parent: branch });
		const childBranch = { parentElement: branch };
		const childLink = makeElement({ href: route, text: label, parent: branch });
		branch.querySelector = selector => selector === ':scope > a[data-mf-nav]' ? parentLink : null;
		childLink.closest = selector => selector === '#topmenu > li' ? branch : null;
		parentLink.closest = selector => selector === '#topmenu > li' ? branch : null;
		branches[name] = parentLink;
		links.push(parentLink, childLink);
		void childBranch;
	}

	const assets = [];
	const document = {
		head: { appendChild(asset) { assets.push(asset); queueMicrotask(() => asset.onload?.()); } },
		createElement(tag) {
			return { tagName: tag.toUpperCase(), remove() {} };
		},
		getElementById(id) {
			return ({ 'mf-guide-trigger': trigger, 'mf-menu-toggle': menuToggle,
				'mf-settings-trigger': settings })[id] || null;
		},
		querySelectorAll(selector) {
			if (selector === '#topmenu a[data-mf-nav]') return links;
			if (selector.includes('#topmenu > li > a')) return Object.values(branches);
			if (selector === '#mf-guide-trigger') return [trigger];
			if (selector === '#mf-settings-trigger') return [settings];
			if (selector.includes('#mf-menu-toggle')) return [menuToggle, trigger];
			return [];
		}
	};
	let config;
	const window = {
		matchMedia: () => ({ matches: false }),
		getComputedStyle: element => ({ display: element === menuToggle ? 'none' : 'block', visibility: 'visible' }),
		driver: { js: { driver(options) { config = options; return { drive() {}, isActive() { return false; } }; } } },
		alert() {}
	};
	return { document, window, trigger, branches, getConfig: () => config, assets };
}

test('guide always highlights visible items for the network, firewall, save and system steps', async () => {
	const fixture = guideFixture();
	new Function('window', 'document', `${guideSource}\nreturn mountThemeGuide;`)(fixture.window, fixture.document)();
	fixture.trigger.click();
	await new Promise(resolve => setTimeout(resolve, 0));

	const steps = fixture.getConfig().steps;
	assert.equal(steps.length, 7);
	assert.ok(steps.every(step => step.element), 'every guide step should have a target');
	assert.equal(steps[2].element, fixture.branches.network);
	assert.equal(steps[3].element, fixture.branches.status);
	assert.ok(steps[4].element, 'save/apply falls back to the current navigation item');
	assert.equal(steps[5].element, fixture.branches.system);
});

test('navigation labels cannot be selected with a pointer', () => {
	assert.match(shellCss, /#topmenu,\s*#topmenu\s*\*\s*\{[^}]*-webkit-user-select:\s*none;[^}]*user-select:\s*none;/s);
});
