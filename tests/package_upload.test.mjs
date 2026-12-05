import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/package-upload.js',
	import.meta.url
), 'utf8');

function makeNode(tag, attrs = {}, children = []) {
	const classes = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
	const listeners = new Map();
	const attrMap = new Map();
	const node = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		style: {},
		value: '',
		files: [],
		disabled: false,
		focused: false,
		clicked: 0,
		parentNode: null,
		children: [],
		isConnected: true,
		classList: {
			add(...names) { names.forEach(n => classes.add(n)); },
			remove(...names) { names.forEach(n => classes.delete(n)); },
			toggle(name, force) {
				if (force === undefined)
					return classes.has(name) ? (classes.delete(name), false) : (classes.add(name), true);
				if (force) classes.add(name);
				else classes.delete(name);
				return Boolean(force);
			},
			contains(name) { return classes.has(name); }
		},
		get className() { return Array.from(classes).join(' '); },
		set className(v) {
			classes.clear();
			String(v || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
		},
		_text: '',
		get textContent() {
			if (!this.children.length) return this._text;
			return this._text + this.children.map(c => c.textContent).join('');
		},
		set textContent(v) {
			this._text = String(v || '');
			this.children = [];
		},
		appendChild(child) {
			if (child && typeof child === 'object') {
				child.parentNode = this;
				this.children.push(child);
			}
			return child;
		},
		replaceChildren(...next) {
			this.children = [];
			next.forEach(c => this.appendChild(c));
		},
		setAttribute(k, v) {
			if (k === 'class') this.className = v;
			else if (k === 'disabled') this.disabled = true;
			else attrMap.set(k, String(v));
		},
		getAttribute(k) {
			if (k === 'class') return this.className;
			return attrMap.has(k) ? attrMap.get(k) : null;
		},
		addEventListener(type, fn) {
			if (!listeners.has(type)) listeners.set(type, []);
			listeners.get(type).push(fn);
		},
		dispatch(type, ev = {}) {
			const event = Object.assign({
				target: this,
				preventDefault() {},
				stopPropagation() {},
				stopImmediatePropagation() {}
			}, ev);
			(listeners.get(type) || []).forEach(fn => fn(event));
			return event;
		},
		click() {
			this.clicked++;
			this.dispatch('click');
		},
		focus() { this.focused = true; },
		contains(other) {
			if (other === this) return true;
			return this.children.some(c => c.contains && c.contains(other));
		},
		closest(sel) {
			let cur = this;
			while (cur) {
				if (sel === '.modal' && cur.classList.contains('modal')) return cur;
				if (sel === '#modal_overlay' && cur.id === 'modal_overlay') return cur;
				cur = cur.parentNode;
			}
			return null;
		},
		querySelector(sel) {
			const targetClass = sel.split(/\s+/).pop().replace(/^\./, '');
			const walk = (n) => {
				for (const c of n.children) {
					if (c.classList && c.classList.contains(targetClass))
						return c;
					const hit = walk(c);
					if (hit) return hit;
				}
				return null;
			};
			return walk(this);
		}
	};

	for (const [k, v] of Object.entries(attrs || {})) {
		if (k === 'click' && typeof v === 'function')
			node.addEventListener('click', v);
		else if (k === 'style' && typeof v === 'string') {
			v.split(';').forEach(pair => {
				const [prop, val] = pair.split(':');
				if (prop && val !== undefined)
					node.style[prop.trim()] = val.trim();
			});
		} else {
			node.setAttribute(k, v);
		}
	}

	const list = Array.isArray(children) ? children : (children ? [children] : []);
	list.forEach(c => {
		if (typeof c === 'string')
			node.appendChild({ nodeType: 3, textContent: c, children: [] });
		else
			node.appendChild(c);
	});
	return node;
}

async function setupPicker() {
	let modalEl = null;
	const overlay = makeNode('div', { class: 'modal-overlay' });
	overlay.id = 'modal_overlay';
	const main = makeNode('div');
	main.id = 'maincontent';
	const uploadBtn = makeNode('button', { class: 'btn', 'data-command': 'upload' }, '上传软件包');
	uploadBtn.matches = () => false;
	uploadBtn.closest = () => uploadBtn;
	main.appendChild(uploadBtn);

	const ui = {
		showModal(title, content, cls) {
			modalEl = makeNode('div', { class: 'modal ' + (cls || '') }, content);
			overlay.replaceChildren(modalEl);
			return modalEl;
		},
		hideModal() {}
	};
	const rpc = {
		declare: () => async () => true,
		getSessionID: () => 'sid'
	};
	const fs = {
		remove: async () => {},
		exec_direct: async () => ({ code: 0, stdout: 'OK', stderr: '' })
	};

	const windowObj = {
		L: {
			hasViewPermission: () => true,
			env: { cgi_base: '/cgi-bin' },
			Request: { post: async () => ({ ok: true, json: () => ({ size: 10 }) }) },
			require: async name => ({ fs, ui, rpc }[name])
		},
		crypto: {
			getRandomValues(arr) { arr.fill(1); return arr; }
		}
	};
	const documentObj = {
		body: { dataset: { page: 'admin-system-opkg' }, classList: { contains: () => true } },
		createTextNode: s => ({ nodeType: 3, textContent: String(s), children: [] }),
		createElementNS: (_, tag) => makeNode(tag)
	};
	const E = (tag, attrs, children) => makeNode(tag, attrs, children);

	const mount = new Function('window', 'document', 'E', `${source}\nreturn mountThemePackageUpload;`)(
		windowObj, documentObj, E
	);
	mount(cb => cb(main));
	await new Promise(r => setTimeout(r, 10));

	main.dispatch('click', { target: uploadBtn });
	await new Promise(r => setTimeout(r, 10));
	return { modal: modalEl, overlay };
}

test('package upload hides native input, supports drag-and-drop, deduplicates, filters invalid files, and removes items', async () => {
	const { modal } = await setupPicker();
	assert.ok(modal, 'modal should open');

	const input = modal.querySelector('.mf-native-file-hidden');
	const zone = modal.querySelector('.mf-pkg-dropzone');
	const list = modal.querySelector('.mf-package-upload-list');
	const errEl = modal.querySelector('.mf-dz-error');
	const submit = modal.querySelector('.cbi-button-action');

	assert.ok(input, 'native file input must be hidden with mf-native-file-hidden');
	assert.ok(zone, 'custom drag-and-drop dropzone must exist');
	assert.equal(zone.focused, true, 'dropzone should receive initial focus');
	assert.equal(submit.disabled, true, 'submit disabled before files selected');

	// Drop valid + invalid files together
	zone.dispatch('drop', {
		dataTransfer: {
			files: [
				{ name: 'maofan-data_1.3.3-r2_all.ipk', size: 47127 },
				{ name: 'SHA256SUMS', size: 220 },
				{ name: 'empty.ipk', size: 0 }
			]
		}
	});

	assert.equal(zone.classList.contains('has-file'), true);
	assert.equal(list.children.length, 1);
	assert.equal(submit.disabled, false);
	assert.equal(submit.textContent, '上传并安装 (1)');
	assert.match(errEl.textContent, /SHA256SUMS/);
	assert.match(errEl.textContent, /empty\.ipk/);

	// Drop another batch with 1 duplicate + 1 new file
	zone.dispatch('drop', {
		dataTransfer: {
			files: [
				{ name: 'maofan-data_1.3.3-r2_all.ipk', size: 48000 },
				{ name: 'luci-theme-maofan_1.3.3-r2_all.ipk', size: 173447 }
			]
		}
	});
	assert.equal(list.children.length, 2);
	assert.equal(submit.textContent, '上传并安装 (2)');
	assert.equal(errEl.textContent, '');

	// Remove first item individually
	const rmBtn = list.children[0].querySelector('.mf-pkg-item-rm');
	rmBtn.click();
	assert.equal(list.children.length, 1);
	assert.equal(submit.textContent, '上传并安装 (1)');

	// Clear all items
	const clearBtn = zone.querySelector('.is-clear');
	clearBtn.click();
	assert.equal(list.children.length, 0);
	assert.equal(submit.disabled, true);
	assert.equal(zone.classList.contains('has-file'), false);
});
