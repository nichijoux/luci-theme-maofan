import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = readFileSync(`${root}/packages/luci-theme-maofan/src/theme/menu-keyboard.js`, 'utf8');

function fixture({ topNav = false, collapsed = false } = {}) {
	let focused = null;
	let keydown;
	function node(tagName, classes = []) {
		const values = new Set(classes);
		const item = {
			tagName: tagName.toUpperCase(), children: [], parentElement: null, attributes: {}, clicks: 0,
			classList: {
				contains(name) { return values.has(name); },
				add(name) { values.add(name); },
				remove(name) { values.delete(name); },
				toggle(name, force) {
					const next = force === undefined ? !values.has(name) : force;
					if (next) values.add(name); else values.delete(name);
					return next;
				}
			},
			append(child) { child.parentElement = this; this.children.push(child); return child; },
			addEventListener(name, callback) { if (name === 'keydown') keydown = callback; },
			contains(target) { return this === target || this.children.some(child => child.contains(target)); },
			closest(selector) {
				for (let current = this; current; current = current.parentElement) {
					if (selector === 'a[href]' && current.tagName === 'A' && current.getAttribute('href')) return current;
					if (selector === '.mf-branch' && current.classList.contains('mf-branch')) return current;
				}
				return null;
			},
			getAttribute(name) { return this.attributes[name] ?? null; },
			setAttribute(name, value) { this.attributes[name] = String(value); },
			getClientRects() { return [{}]; },
			focus() { focused = this; },
			click() { this.clicks++; }
		};
		return item;
	}
	const nav = node('ul');
	const branch = nav.append(node('li', ['mf-branch']));
	const branchLink = branch.append(node('a'));
	branchLink.setAttribute('href', '#');
	branchLink.setAttribute('role', 'button');
	const submenu = branch.append(node('ul'));
	const firstItem = submenu.append(node('li'));
	const firstLink = firstItem.append(node('a'));
	firstLink.setAttribute('href', '/first');
	const secondItem = submenu.append(node('li'));
	const secondLink = secondItem.append(node('a'));
	secondLink.setAttribute('href', '/second');
	const secondTopItem = nav.append(node('li'));
	const secondTopLink = secondTopItem.append(node('a'));
	secondTopLink.setAttribute('href', '/other');

	const window = { innerWidth: 1280, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }) };
	const setBranchOpen = (item, open) => item.classList.toggle('mf-open', open);
	const mount = new Function('window', `${source}\nreturn mountThemeMenuKeyboard;`)(window);
	mount(nav, {
		isTopNav: () => topNav,
		isCollapsed: () => collapsed,
		setBranchOpen,
		expandSidebar() { collapsed = false; }
	});
	function press(target, key) {
		let prevented = false;
		keydown({ key, target, preventDefault() { prevented = true; }, altKey: false, ctrlKey: false, metaKey: false });
		return prevented;
	}
	return { nav, branch, branchLink, firstLink, secondLink, secondTopLink, press, focused: () => focused };
}

test('Arrow keys open branches and move focus through submenu items', () => {
	const fx = fixture();
	assert.equal(fx.press(fx.branchLink, 'ArrowDown'), true);
	assert.equal(fx.branch.classList.contains('mf-open'), true);
	assert.equal(fx.focused(), fx.firstLink);
	fx.press(fx.branchLink, 'ArrowUp');
	assert.equal(fx.focused(), fx.secondLink);
	fx.press(fx.firstLink, 'ArrowDown');
	assert.equal(fx.focused(), fx.secondLink);
	fx.press(fx.firstLink, 'Home');
	assert.equal(fx.focused(), fx.firstLink);
	fx.press(fx.firstLink, 'End');
	assert.equal(fx.focused(), fx.secondLink);
});

test('Left and Escape close a branch and return focus to its trigger', () => {
	const fx = fixture();
	fx.press(fx.branchLink, 'ArrowDown');
	assert.equal(fx.press(fx.firstLink, 'ArrowLeft'), true);
	assert.equal(fx.branch.classList.contains('mf-open'), false);
	assert.equal(fx.focused(), fx.branchLink);
	fx.press(fx.branchLink, 'ArrowDown');
	fx.press(fx.firstLink, 'Escape');
	assert.equal(fx.branch.classList.contains('mf-open'), false);
	assert.equal(fx.focused(), fx.branchLink);
});

test('horizontal top navigation uses Left and Right to move between primary links', () => {
	const fx = fixture({ topNav: true });
	fx.press(fx.branchLink, 'ArrowRight');
	assert.equal(fx.focused(), fx.secondTopLink);
	fx.press(fx.secondTopLink, 'ArrowLeft');
	assert.equal(fx.focused(), fx.branchLink);
});

test('Space toggles branch links and expands a collapsed sidebar before focus', () => {
	const fx = fixture({ collapsed: true });
	assert.equal(fx.press(fx.branchLink, ' '), true);
	assert.equal(fx.branchLink.clicks, 1);
	fx.press(fx.branchLink, 'ArrowRight');
	assert.equal(fx.focused(), fx.firstLink);
});
