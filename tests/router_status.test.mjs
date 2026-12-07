import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const sourceDir = new URL('../packages/luci-app-maofan/htdocs/luci-static/resources/maofan/', import.meta.url);

class Element {
	constructor(tag) {
		this.tag = tag;
		this.children = [];
		this.attributes = {};
		this.style = {};
		this.hidden = false;
		this.parentNode = null;
		this._text = '';
		this._className = '';
		const owner = this;
		this.classList = {
			contains(name) { return owner.className.split(/\s+/).includes(name); },
			toggle(name, force) {
				const names = new Set(owner.className.split(/\s+/).filter(Boolean));
				if (force ?? !names.has(name)) names.add(name); else names.delete(name);
				owner.className = [...names].join(' ');
			}
		};
	}
	get className() { return this._className; }
	set className(value) { this._className = String(value); }
	get textContent() { return this._text || this.children.map(child => child.textContent).join(''); }
	set textContent(value) {
		this._text = String(value);
		this.children.forEach(child => { child.parentNode = null; });
		this.children = [];
	}
	appendChild(child) {
		if (child.parentNode) child.remove();
		this.children.push(child); child.parentNode = this; return child;
	}
	replaceChildren(...nodes) {
		this.children.forEach(child => { child.parentNode = null; });
		this.children = [];
		nodes.forEach(node => this.appendChild(node));
	}
	remove() {
		if (!this.parentNode) return;
		const siblings = this.parentNode.children;
		siblings.splice(siblings.indexOf(this), 1); this.parentNode = null;
	}
	setAttribute(name, value) {
		this.attributes[name] = String(value);
		if (name === 'class') this.className = value;
	}
	getAttribute(name) { return this.attributes[name] ?? null; }
	removeAttribute(name) { delete this.attributes[name]; }
}

function createRuntime() {
	const document = {
		createElement: tag => new Element(tag),
		createElementNS: (_, tag) => new Element(tag)
	};
	const cache = new Map();
	const environment = { document, baseclass: { extend: value => value } };
	function load(name) {
		if (cache.has(name)) return cache.get(name);
		const text = readFileSync(new URL(name + '.js', sourceDir), 'utf8');
		const scope = { ...environment };
		for (const match of text.matchAll(/'require maofan\.([\w_]+) as (\w+)';/g))
			scope[match[2]] = load(match[1]);
		const module = new Function(...Object.keys(scope), text)(...Object.values(scope));
		cache.set(name, module);
		return module;
	}
	const dom = load('dom');
	return { dom, status: load('router_status') };
}

function find(node, predicate) {
	if (predicate(node)) return node;
	for (const child of node.children) {
		const result = find(child, predicate);
		if (result) return result;
	}
	return null;
}

function fixture() {
	const { dom, status } = createRuntime();
	const view = status.create(dom.el('h3', '', '路由器状态'), {}, () => {});
	return { dom, view, resources: view.el.children.find(child => child.className === 'mf-hw-resources') };
}

function update(view, memory, storage) {
	view.update({ memory, storage, features: {}, temperatures: {}, settings: {} });
}

function ring(resource) { return resource.children.find(child => child.className === 'mf-resource-ring'); }
function percentage(resource) { return ring(resource).children.find(child => child.tag === 'text'); }
function arc(resource) { return ring(resource).children.find(child => child.className === 'mf-resource-arc'); }

test('router status renders two accessible SVG resource rings in place of progress bars', () => {
	const { view, resources } = fixture();
	assert.ok(resources, 'resource meters share a dedicated compact row');
	assert.deepEqual(resources.children.map(node => node.getAttribute('data-resource')), ['memory', 'storage']);
	for (const item of resources.children) {
		assert.equal(item.getAttribute('role'), 'img');
		assert.match(item.getAttribute('aria-label'), /数据不可用/);
		assert.equal(ring(item).tag, 'svg');
		assert.equal(ring(item).getAttribute('aria-hidden'), 'true');
		assert.equal(percentage(item).textContent, '—');
	}
	assert.equal(find(view.el, node => node.className === 'mf-hw-bar'), null);
});

test('resource rings handle 0%, 100%, warning thresholds and low-space status', () => {
	const { view, resources } = fixture();
	const [memory, storage] = resources.children;
	update(view, { total: 1000, available: 0 }, { btotal: 100, bavail: 0, frsize: 4096 });
	assert.equal(percentage(memory).textContent, '100%');
	assert.equal(arc(memory).getAttribute('stroke-dashoffset'), '0.000');
	assert.equal(arc(memory).getAttribute('visibility'), 'visible');
	assert.match(memory.className, /tone-danger/);
	assert.equal(percentage(storage).textContent, '100%');
	assert.match(storage.getAttribute('aria-label'), /空间不足/);
	assert.match(storage.className, /tone-danger/);

	update(view, { total: 1000, available: 1000 }, { btotal: 104857600, bavail: 104857600, frsize: 1024 });
	assert.equal(percentage(memory).textContent, '0%');
	assert.equal(arc(memory).getAttribute('visibility'), 'hidden', '0% avoids a round-cap dot');
	assert.equal(percentage(storage).textContent, '0%');
	assert.equal(arc(storage).getAttribute('visibility'), 'hidden');
	assert.match(memory.className, /tone-normal/);

	update(view, { total: 1000, available: 250 }, { btotal: 104857600, bavail: 15728640, frsize: 1024 });
	assert.equal(percentage(memory).textContent, '75%');
	assert.match(memory.className, /tone-warn/);
	assert.match(storage.className, /tone-warn/);
	assert.doesNotMatch(storage.getAttribute('aria-label'), /空间不足/);
});

test('invalid and unavailable memory or storage is announced without fabricating a percentage', () => {
	const { view, resources } = fixture();
	const [memory, storage] = resources.children;
	for (const [mem, disk] of [
		[{ total: 0, available: 0 }, { btotal: 0, bavail: 0, frsize: 1024 }],
		[{ total: 1000, available: 1001 }, { btotal: 100, bavail: -1, frsize: 1024 }],
		[{ total: 1000, available: -1 }, { btotal: 100, bavail: 101, frsize: 1024 }],
		[{}, { btotal: 100, bavail: 20, frsize: 0 }],
		[null, null]
	]) {
		update(view, mem, disk);
		for (const item of resources.children) {
			assert.equal(percentage(item).textContent, '—');
			assert.equal(arc(item).getAttribute('visibility'), 'hidden');
			assert.match(item.getAttribute('aria-label'), /数据不可用/);
			assert.match(item.className, /tone-unknown/);
		}
	}
	assert.equal(memory.getAttribute('data-mf-tooltip'), memory.getAttribute('aria-label'));
	assert.equal(storage.getAttribute('data-mf-tooltip'), storage.getAttribute('aria-label'));
	assert.equal(memory.getAttribute('title'), null);
	assert.equal(storage.getAttribute('title'), null);
});

test('resource chart styles use theme tokens and respect mobile and reduced motion', () => {
	const css = readFileSync(new URL('../packages/luci-app-maofan/src/dashboard/05-layout.css', import.meta.url), 'utf8');
	assert.match(css, /\.mf-hw-resources\s*\{[^}]*repeat\(2, minmax\(0, 1fr\)\)/);
	assert.match(css, /\.mf-resource-arc\s*\{[^}]*var\(--mf-accent\)/);
	assert.match(css, /\.mf-resource\.tone-warn \.mf-resource-arc\s*\{[^}]*var\(--mf-warn\)/);
	assert.match(css, /\.mf-resource\.tone-danger \.mf-resource-arc\s*\{[^}]*var\(--mf-danger\)/);
	assert.match(css, /prefers-reduced-motion:\s*reduce/);
});
