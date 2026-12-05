import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../packages/luci-theme-maofan/htdocs/luci-static/maofan/realtime-charts.js', import.meta.url), 'utf8');

// Minimal DOM with real ancestry and selector traversal; observers and the frame
// clock are driven explicitly so delayed callbacks can be tested after teardown.
class Element {
	constructor(tag) {
		this.tagName = tag.toUpperCase(); this.nodeType = 1;
		this.children = []; this.parentNode = null; this.attrs = new Map();
		this.dataset = {}; this.listeners = new Map(); this._text = '';
		this.offsetWidth = 602; this.visible = true; this.visibility = 'visible';
		this.style = { setProperty() {} };
		this.className = '';
		this.classList = {
			contains: n => this.className.split(/\s+/).includes(n),
			add: (...ns) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...ns])].join(' '); },
			remove: n => { this.className = this.className.split(/\s+/).filter(x => x !== n).join(' '); },
			toggle: (n, force) => force ? this.classList.add(n) : this.classList.remove(n)
		};
	}
	get parentElement() { return this.parentNode; }
	get firstElementChild() { return this.children[0] || null; }
	get firstChild() { return this.firstElementChild; }
	get nextElementSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null; }
	get textContent() { return this._text + this.children.map(n => n.textContent).join(''); }
	set textContent(v) { this.children.forEach(n => { n.parentNode = null; }); this.children = []; this._text = String(v); }
	appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.children.push(n); return n; }
	removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; return n; }
	contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
	getAttribute(n) { return n === 'id' ? this.id || null : this.attrs.get(n) ?? null; }
	setAttribute(n, v) { if (n === 'id') this.id = String(v); else this.attrs.set(n, String(v)); }
	matches(selector) {
		return selector.split(',').some(s => {
			s = s.trim();
			if (s.startsWith('#')) return this.id === s.slice(1);
			if (s.startsWith('.')) return this.classList.contains(s.slice(1));
			if (s === 'polyline[id]') return this.tagName === 'POLYLINE' && !!this.id;
			return this.tagName.toLowerCase() === s;
		});
	}
	closest(s) { for (let n = this; n; n = n.parentNode) if (n.matches(s)) return n; return null; }
	querySelectorAll(s) {
		this.queries = (this.queries || 0) + 1;
		const out = [];
		const visit = n => n.children.forEach(c => { if (c.matches(s)) out.push(c); visit(c); });
		visit(this); return out;
	}
	querySelector(s) { return this.querySelectorAll(s)[0] || null; }
	getClientRects() { return this.visible && this.offsetWidth > 0 ? [{}] : []; }
	getBoundingClientRect() { return { width: this.offsetWidth, height: 298 }; }
	getContext() { return {}; }
	addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
	dispatchEvent(event) { for (const fn of this.listeners.get(event.type) || []) fn(event); }
}

function graph(parent, { note = false, empty = false } = {}) {
	const box = parent.appendChild(new Element('div'));
	const svg = box.appendChild(new Element('svg'));
	const populate = () => {
		const line = svg.appendChild(new Element('polyline')); line.id = 'rx';
		line.setAttribute('points', '0,298 0,149 600,149 600,298 0,298');
		const label = svg.appendChild(new Element('text')); label.id = 'label_75'; label.textContent = '75 MB/s';
		return { line, label };
	};
	const parts = empty ? {} : populate();
	let small;
	if (note) { const wrap = parent.appendChild(new Element('div')); small = wrap.appendChild(new Element('small')); small.textContent = '3 minutes'; }
	return { box, svg, ...parts, small, populate };
}

function harness(setup = () => {}) {
	const document = new Element('document'); document.documentElement = new Element('html');
	document.body = document.documentElement.appendChild(new Element('body'));
	const main = document.body.appendChild(new Element('main')); main.id = 'maincontent';
	document.getElementById = id => document.documentElement.querySelector('#' + id);
	document.createElement = tag => new Element(tag);
	const frames = new Map(), timers = new Map(), observers = [], charts = []; let nextFrame = 0, nextTimer = 0;
	class Observer {
		constructor(callback) { this.callback = callback; this.active = true; observers.push(this); }
		observe(target, options) { this.target = target; this.options = options; }
		disconnect() { this.active = false; }
		fire(records = []) { if (this.active) this.callback(records); }
	}
	class Resize extends Observer {}
	class Intersection extends Observer {}
	class Chart {
		constructor(ctx, config) { Object.assign(this, config); this.updates = 0; this.resizes = 0; this.destroys = 0; charts.push(this); }
		update() { assert.equal(this.destroys, 0); this.updates++; }
		resize() { assert.equal(this.destroys, 0); this.resizes++; }
		destroy() { this.destroys++; }
		setDatasetVisibility(i, visible) { this.data.datasets[i].hidden = !visible; }
	}
	const initial = setup(main);
	const context = vm.createContext({ document, window: { Chart }, MutationObserver: Observer, ResizeObserver: Resize, IntersectionObserver: Intersection,
		getComputedStyle: el => ({ getPropertyValue: () => '', visibility: el.visibility, display: 'block' }),
		requestAnimationFrame: fn => { const id = nextFrame++; frames.set(id, fn); return id; },
		cancelAnimationFrame: id => frames.delete(id),
		setInterval: fn => { const id = nextTimer++; timers.set(id, fn); return id; }, clearInterval: id => timers.delete(id)
	});
	vm.runInContext(source.replace(/\}\)\(\);\s*$/, 'window.testApi = { parseLabelValue, detectScale, formatValue, formatAxisTick };\n})();'), context);
	return { document, main, initial, charts, observers, frames, timers, api: context.window.testApi,
		flush() { const work = [...frames.values()]; frames.clear(); work.forEach(fn => fn()); },
		emit(roots = [], mutations = []) { document.dispatchEvent({ type: 'mf:luci-mutations', detail: { roots, mutations } }); },
		poll() { [...timers.values()].forEach(fn => fn()); }
	};
}

test('rates preserve byte/bit case and decimal/binary multipliers through tera', () => {
	const { api } = harness();
	for (const [unit, kind, multiplier] of [
		['B/s', 'byterate', 1], ['b/s', 'bitrate', 1], ['bps', 'bitrate', 1],
		['kB/s', 'byterate', 1e3], ['KB/s', 'byterate', 1e3], ['Kbps', 'bitrate', 1e3],
		['MB/s', 'byterate', 1e6], ['Mbps', 'bitrate', 1e6], ['Mbit/s', 'bitrate', 1e6],
		['GB/s', 'byterate', 1e9], ['Gbit/s', 'bitrate', 1e9],
		['TB/s', 'byterate', 1e12], ['Tbit/s', 'bitrate', 1e12],
		['KiB/s', 'byterate', 1024], ['Kibit/s', 'bitrate', 1024],
		['MiB/s', 'byterate', 1024 ** 2], ['Mibps', 'bitrate', 1024 ** 2],
		['GiB/s', 'byterate', 1024 ** 3], ['Gib/s', 'bitrate', 1024 ** 3],
		['TiB/s', 'byterate', 1024 ** 4], ['Tibit/s', 'bitrate', 1024 ** 4]
	]) {
		const parsed = api.parseLabelValue(`2 ${unit}`);
		assert.equal(parsed.kind, kind, unit); assert.equal(parsed.value, 2 * multiplier, unit);
	}
	assert.equal(api.parseLabelValue('75 kbit/s (9.38 kB/s)').value, 75000);
	assert.equal(api.parseLabelValue('waiting'), null);
});

test('byte scale drives data, axis and tooltip; SVG DOM invariants survive', () => {
	const h = harness(main => graph(main)); h.flush();
	const { svg, box } = h.initial, chart = h.charts[0];
	assert.equal(box.firstChild, svg); assert.equal(svg.parentNode, box);
	assert.equal(chart.data.datasets[0].data[0].y, 50e6);
	assert.equal(chart.options.scales.y.max, 100e6);
	assert.equal(chart.options.scales.y.ticks.callback(50e6), '50.0MB');
	assert.match(chart.options.plugins.tooltip.callbacks.label({ parsed: { y: 50e6 }, dataset: chart.data.datasets[0] }), /50.00 MB\/s/);
});

test('no-label and negative dBm scales remain usable without readiness flags', () => {
	const { api } = harness(); const svg = new Element('svg');
	const fallback = api.detectScale(svg, 100); assert.equal(fallback.yToValue(50), 0.5);
	for (const [id, value] of [['label_75', '-40 dBm'], ['label_25', '-80 dBm']]) {
		const label = svg.appendChild(new Element('text')); label.id = id; label.textContent = value;
	}
	const scale = api.detectScale(svg, 100);
	assert.equal(scale.yToValue(25), -40); assert.equal(scale.yToValue(75), -80);
	assert.equal('ready' in scale, false);
});

test('hidden document defers dirty data and theme until visibility catchup', () => {
	const h = harness(main => graph(main)); h.flush(); const chart = h.charts[0], count = chart.updates;
	h.document.hidden = true;
	h.initial.label.textContent = '150 MB/s';
	h.observers.find(o => o.target === h.initial.svg).fire();
	h.document.documentElement.setAttribute('data-darkmode', 'true');
	h.observers.find(o => o.target === h.document.documentElement).fire();
	assert.equal(h.frames.size, 0); assert.equal(chart.updates, count);
	h.document.hidden = false; h.document.dispatchEvent({ type: 'visibilitychange' }); h.flush();
	assert.equal(chart.data.datasets[0].data[0].y, 100e6);
	assert.equal(chart.data.datasets[0].borderColor, '#f39c4b');
});

test('invisible and nonintersecting charts catch up, including unchanged SVG signatures', () => {
	const h = harness(main => graph(main)); h.flush(); const chart = h.charts[0];
	h.initial.box.visibility = 'hidden'; h.initial.label.textContent = '150 MB/s';
	h.observers.find(o => o.target === h.initial.svg).fire(); h.flush();
	assert.equal(chart.data.datasets[0].data[0].y, 50e6);
	h.initial.box.visibility = 'visible'; h.poll(); h.flush();
	assert.equal(chart.data.datasets[0].data[0].y, 100e6);
	const io = h.observers.find(o => o.constructor.name === 'Intersection');
	io.fire([{ isIntersecting: false }]); const updates = chart.updates;
	h.initial.label.textContent = '300 MB/s'; h.observers.find(o => o.target === h.initial.svg).fire(); h.flush();
	assert.equal(chart.updates, updates);
	io.fire([{ isIntersecting: true }]); h.flush(); assert.equal(chart.data.datasets[0].data[0].y, 200e6);
});

test('zero-width tabs keep dirty work and coalesce catchup into one frame', () => {
	const h = harness(main => { const g = graph(main); g.box.offsetWidth = 0; return g; });
	assert.equal(h.frames.size, 0); assert.equal(h.charts[0].updates, 0);
	const resize = h.observers.find(o => o.constructor.name === 'Resize');
	h.initial.box.offsetWidth = 602;
	resize.fire(); resize.fire(); h.poll();
	assert.equal(h.frames.size, 1);
	// A page can become hidden between scheduling and executing a frame.
	h.document.hidden = true; h.flush(); assert.equal(h.charts[0].updates, 0);
	h.document.hidden = false; h.document.dispatchEvent({ type: 'visibilitychange' });
	h.flush(); assert.equal(h.charts[0].updates, 1);
	assert.equal(h.charts[0].data.datasets[0].data[0].y, 50e6);
});

test('removal destroys all per-instance resources, cancels frame zero, and permits rebinding', () => {
	const h = harness(main => graph(main, { note: true }));
	const perInstance = h.observers.filter(o => o.target !== h.document.body && o.target !== h.document.documentElement);
	const lateCallbacks = perInstance.map(o => o.callback);
	assert.equal(h.frames.has(0), true);
	h.main.removeChild(h.initial.box); h.emit([], [{ type: 'childList', target: h.main, addedNodes: [], removedNodes: [h.initial.box] }]);
	assert.equal(h.charts[0].destroys, 1); assert.equal(h.frames.size, 0); assert.equal(h.timers.size, 0);
	assert.ok(perInstance.every(o => !o.active)); assert.equal(h.initial.svg._mfChartBound, undefined);
	assert.equal(h.initial.box.children.length, 1); assert.equal(h.initial.small.parentNode.classList.contains('mf-rt-scale-hidden'), false);
	lateCallbacks.forEach(fn => fn([{ isIntersecting: true }])); h.flush(); h.poll();
	assert.equal(h.charts[0].destroys, 1);
	h.main.appendChild(h.initial.box); h.emit([h.initial.box]); h.flush();
	assert.equal(h.charts.length, 2); assert.equal(h.initial.box.children.length, 2);
});

test('standalone poll also destroys detached charts', () => {
	const h = harness(main => graph(main)); h.flush(); h.main.removeChild(h.initial.box); h.poll();
	assert.equal(h.charts[0].destroys, 1); assert.equal(h.timers.size, 0);
});

test('shared discovery uses added subtrees, retires fallback and discovers staged SVGs', () => {
	const h = harness(); const fallback = h.observers.find(o => o.target === h.document.body);
	const first = graph(h.main); const scans = h.main.queries;
	h.emit([h.main], [{ type: 'childList', target: h.main, addedNodes: [first.box] }]); h.flush();
	assert.equal(h.charts.length, 1); assert.equal(h.main.queries, scans); assert.equal(fallback.active, false);
	const staged = graph(h.main, { empty: true }); h.emit([staged.box]); assert.equal(h.charts.length, 1);
	const { line, label } = staged.populate();
	h.emit([h.main], [{ type: 'childList', target: staged.svg, addedNodes: [line, label] }]); h.flush();
	assert.equal(h.charts.length, 2);
	h.emit([first.box, staged.box]); assert.equal(h.charts.length, 2);
	const beforeAttributes = h.main.queries;
	h.emit([h.main], [{ type: 'attributes', target: h.main, attributeName: 'class' }]);
	assert.equal(h.main.queries, beforeAttributes);
});

test('standalone discovery is incremental and generated overlays do not schedule feedback', () => {
	const h = harness(); const fallback = h.observers.find(o => o.target === h.document.body);
	const g = graph(h.main); const scans = h.main.queries;
	fallback.fire([{ type: 'childList', target: h.main, addedNodes: [g.box] }]); h.flush();
	assert.equal(h.charts.length, 1); assert.equal(h.main.queries, scans);
	const overlay = g.box.children[1];
	fallback.fire([{ type: 'childList', target: overlay.children[0], addedNodes: [new Element('span')] }]);
	assert.equal(h.frames.size, 0);
});
