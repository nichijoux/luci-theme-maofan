import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const helpersSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/00-helpers.js', import.meta.url
), 'utf8');

const routesProcsSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme-pages/routes-processes.js',
	import.meta.url
), 'utf8');

function createEl(tag, opts = {}, children = []) {
	const attrs = new Map();
	const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
	const listeners = new Map();
	const dataset = {};
	const el = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		id: opts.id || '',
		type: opts.type || '',
		value: opts.value || '',
		hidden: Boolean(opts.hidden),
		parentNode: null,
		get parentElement() { return this.parentNode; },
		children: [],
		childNodes: [],
		get firstChild() { return this.childNodes[0] || null; },
		get firstElementChild() { return this.children[0] || null; },
		get lastElementChild() { return this.children[this.children.length - 1] || null; },
		get nextElementSibling() {
			if (!this.parentNode) return null;
			const idx = this.parentNode.children.indexOf(this);
			return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
		},
		get dataset() { return dataset; },
		_text: opts.text || '',
		classList: {
			add(...names) { names.forEach(n => classes.add(n)); },
			remove(...names) { names.forEach(n => classes.delete(n)); },
			contains(name) { return classes.has(name); },
			toggle(name, force) {
				if (force === undefined) {
					if (classes.has(name)) { classes.delete(name); return false; }
					classes.add(name); return true;
				}
				if (force) classes.add(name);
				else classes.delete(name);
				return Boolean(force);
			}
		},
		get className() { return Array.from(classes).join(' '); },
		set className(val) {
			classes.clear();
			String(val || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
		},
		get textContent() {
			if (!this.childNodes.length)
				return this._text;
			return this._text + this.childNodes.map(c => c.textContent || '').join(' ');
		},
		set textContent(val) {
			this._text = String(val || '');
			this.children = [];
			this.childNodes = [];
		},
		getAttribute(name) {
			if (name === 'id') return this.id || null;
			if (name === 'class') return this.className || null;
			return attrs.has(name) ? attrs.get(name) : null;
		},
		setAttribute(name, val) {
			if (name === 'id') this.id = String(val);
			else if (name === 'class') this.className = String(val);
			else attrs.set(name, String(val));
		},
		hasAttribute(name) {
			if (name === 'id') return Boolean(this.id);
			if (name === 'class') return classes.size > 0;
			return attrs.has(name);
		},
		removeAttribute(name) { attrs.delete(name); },
		appendChild(child) {
			if (child.parentNode) child.parentNode.removeChild(child);
			child.parentNode = this;
			this.childNodes.push(child);
			if (child.nodeType === 1) this.children.push(child);
			return child;
		},
		insertBefore(child, ref) {
			if (!ref) return this.appendChild(child);
			if (child.parentNode) child.parentNode.removeChild(child);
			child.parentNode = this;
			const nIdx = this.childNodes.indexOf(ref);
			if (nIdx === -1) this.childNodes.push(child);
			else this.childNodes.splice(nIdx, 0, child);
			if (child.nodeType === 1) {
				const eIdx = this.children.indexOf(ref);
				if (eIdx === -1) this.children.push(child);
				else this.children.splice(eIdx, 0, child);
			}
			return child;
		},
		removeChild(child) {
			const idx = this.childNodes.indexOf(child);
			if (idx !== -1) this.childNodes.splice(idx, 1);
			const eidx = this.children.indexOf(child);
			if (eidx !== -1) this.children.splice(eidx, 1);
			child.parentNode = null;
			return child;
		},
		addEventListener(type, fn, capture = false) {
			const key = `${type}:${capture ? 'cap' : 'bub'}`;
			if (!listeners.has(key)) listeners.set(key, []);
			listeners.get(key).push(fn);
		},
		dispatchEvent(ev) {
			const event = { target: this, currentTarget: this, preventDefault() {}, ...ev };
			const path = [];
			let cur = this;
			while (cur) { path.push(cur); cur = cur.parentNode; }
			for (let i = path.length - 1; i >= 0; i--) {
				event.currentTarget = path[i];
				for (const fn of (path[i]._getListeners(event.type, true)))
					fn.call(path[i], event);
			}
			for (let i = 0; i < path.length; i++) {
				event.currentTarget = path[i];
				for (const fn of (path[i]._getListeners(event.type, false)))
					fn.call(path[i], event);
			}
		},
		click() { this.dispatchEvent({ type: 'click' }); },
		_getListeners(type, capture) {
			return listeners.get(`${type}:${capture ? 'cap' : 'bub'}`) || [];
		},
		matches(selector) { return matchAny(this, selector); },
		closest(selector) {
			let cur = this;
			while (cur) {
				if (matchAny(cur, selector)) return cur;
				cur = cur.parentNode;
			}
			return null;
		},
		querySelector(selector) { return queryAll(this, selector)[0] || null; },
		querySelectorAll(selector) { return queryAll(this, selector); }
	};
	if (opts.attrs) {
		for (const [k, v] of Object.entries(opts.attrs))
			el.setAttribute(k, v);
	}
	children.forEach(c => el.appendChild(c));
	return el;
}

function matchSimple(el, part) {
	let rest = part.trim();
	if (!rest) return false;

	const nots = [];
	rest = rest.replace(/:not\(([^()]+)\)/g, (_, inner) => {
		nots.push(inner.trim());
		return '';
	});

	const attrChecks = [];
	rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_, name, val) => {
		attrChecks.push([name.trim(), val]);
		return '';
	});

	const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
	if (idMatch) {
		if (el.id !== idMatch[1]) return false;
		rest = rest.replace(idMatch[0], '');
	}

	const classMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(m => m[1]);
	for (const cls of classMatches) {
		if (!el.classList.contains(cls)) return false;
	}
	rest = rest.replace(/\.[A-Za-z0-9_-]+/g, '');

	const tag = rest.trim();
	if (tag && tag !== '*' && el.tagName !== tag.toUpperCase())
		return false;

	for (const [name, val] of attrChecks) {
		if (!el.hasAttribute(name)) return false;
		if (val !== undefined && el.getAttribute(name) !== val) return false;
	}

	for (const neg of nots) {
		if (matchSimple(el, neg)) return false;
	}
	return true;
}

function matchAny(el, selector) {
	return selector.split(',').some(sel => matchSimple(el, sel.trim()));
}

function matchDescendantChain(el, tokens, root) {
	if (!matchSimple(el, tokens[tokens.length - 1]))
		return false;
	let idx = tokens.length - 2;
	let cur = el;
	while (idx >= 0) {
		const op = tokens[idx];
		if (op === '>') {
			const parentSel = tokens[idx - 1];
			cur = cur.parentNode;
			if (!cur || !matchSimple(cur, parentSel)) return false;
			idx -= 2;
		} else {
			let found = null;
			let p = cur.parentNode;
			while (p) {
				if (matchSimple(p, op)) { found = p; break; }
				if (p === root) break;
				p = p.parentNode;
			}
			if (!found) return false;
			cur = found;
			idx -= 1;
		}
	}
	return true;
}

function queryAll(root, selector) {
	const results = [];
	const seen = new Set();
	for (const rawSel of selector.split(',')) {
		const sel = rawSel.trim();
		if (sel.startsWith(':scope >')) {
			const chain = sel.slice(':scope >'.length).split('>').map(s => s.trim());
			let frontier = [root];
			for (const step of chain) {
				const next = [];
				for (const node of frontier) {
					for (const child of node.children) {
						if (matchSimple(child, step)) next.push(child);
					}
				}
				frontier = next;
			}
			for (const hit of frontier) {
				if (!seen.has(hit)) { seen.add(hit); results.push(hit); }
			}
		} else {
			const tokens = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/).filter(Boolean);
			const visit = (node) => {
				for (const child of node.children) {
					if (matchDescendantChain(child, tokens, root) && !seen.has(child)) {
						seen.add(child);
						results.push(child);
					}
					visit(child);
				}
			};
			visit(root);
		}
	}
	return results;
}

function mountPage(page, view, bridge = false) {
	const body = createEl('body', { attrs: { 'data-page': page } }, [view]);
	const document = {
		body,
		createElement: tag => createEl(tag)
	};
	const runtime = new Function('document', `${helpersSrc}\nreturn { normalizeText, setAttrIfChanged, removeAttrIfPresent, setTextIfChanged, setStatusCardCollapsed, createSvgIcon, THEME_ICON_PATHS };`)(document);
	let registered;
	runtime.registerPage = (key, mount) => { assert.equal(key, 'routes-processes'); registered = mount; };
	const fn = bridge
		? new Function('window', 'document', 'requestAnimationFrame',
			`(function() { "use strict"; ${routesProcsSrc}\n})();`)(
			{ __mfThemeRuntime: runtime }, document, cb => cb()) || registered
		: new Function('document', 'MutationObserver', 'requestAnimationFrame',
			`"use strict";\n${helpersSrc}\n${routesProcsSrc}\nreturn mountThemeRoutesAndProcesses;`
		)(document, function() { throw new Error('page modules must use shared subscriptions'); }, cb => cb());
	const subscriptions = [];
	fn((cb, batch) => { subscriptions.push({ cb, batch }); cb(view); });
	return {
		notify(records, roots = [view]) {
			for (const sub of subscriptions) {
				roots.forEach(sub.cb);
				sub.batch?.(records, roots);
			}
		}
	};
}

test('routes and processes standalone IIFE registers and mounts through runtime helpers', () => {
	for (const page of ['admin-status-routes', 'admin-status-processes']) {
		const view = createEl('div', { id: 'view' }, [
			createEl('h3', { text: '活动的 IPv4 路由' }),
			createEl('table', { className: 'table' }, [createEl('tr', {}, [createEl('td', { text: '100' })])])
		]);
		mountPage(page, view, true);
		assert.equal(view.querySelectorAll('.mf-fw-controls').length, 1);
	}
});

test('shared batches refresh routes and processes without duplicate mounting', () => {
	for (const page of ['admin-status-routes', 'admin-status-processes']) {
		const row = createEl('tr', { className: 'tr' }, [
			createEl('td', { text: '100' }), createEl('td', { text: 'root' }),
			createEl('td', { text: '/usr/sbin/example' }), createEl('td', { text: '1%' }),
			createEl('td', { text: '2%' })
		]);
		const table = createEl('table', { className: 'table' }, [row]);
		const unrelated = createEl('p', { text: 'unrelated' });
		const view = createEl('div', { id: 'view' }, [
			unrelated, createEl('h3', { text: '活动的 IPv4 路由' }), table
		]);
		const dispatcher = mountPage(page, view);
		const badge = view.querySelector('.mf-fw-count');
		const initial = badge.textContent;
		const added = createEl('tr', { className: 'tr' }, row.children.map(c => createEl('td', { text: c.textContent })));
		table.appendChild(added);
		dispatcher.notify([{ type: 'childList', target: unrelated }]);
		assert.equal(badge.textContent, initial);
		dispatcher.notify([{ type: 'childList', target: table, addedNodes: [added] }], [table, view]);
		assert.equal(badge.textContent, page.endsWith('routes') ? '1 分组 · 2 条记录' : '2 进程');
		assert.equal(view.querySelectorAll('.mf-fw-controls').length, 1);
		const search = view.querySelector('.mf-fw-search');
		search.value = 'unique';
		search.dispatchEvent({ type: 'input' });
		added.children[2].textContent = 'unique';
		dispatcher.notify([{ type: 'characterData', target: added.children[2] }]);
		assert.match(badge.textContent, /1.*2/);
	}
});

test('routes page wraps sections into collapsible cards with section, interface, and keyword filters', () => {
	const arpRow1 = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td', text: '192.168.31.21' }),
		createEl('td', { className: 'td', text: 'FA:9C:41:11:15:F0' }),
		createEl('td', { className: 'td' }, [createEl('span', { className: 'ifacebadge', text: 'lan' })])
	]);
	const arpTable = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [
			createEl('th', { text: 'IPv4 地址' }),
			createEl('th', { text: 'MAC 地址' }),
			createEl('th', { text: '接口' })
		]),
		arpRow1
	]);

	const r4Row1 = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td' }, [createEl('span', { className: 'ifacebadge', text: 'wan' })]),
		createEl('td', { className: 'td', text: '0.0.0.0/0' }),
		createEl('td', { className: 'td', text: '10.0.0.1' }),
		createEl('td', { className: 'td', text: '0' }),
		createEl('td', { className: 'td', text: 'main' }),
		createEl('td', { className: 'td', text: 'dhcp' })
	]);
	const r4Row2 = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td' }, [createEl('span', { className: 'ifacebadge', text: 'lan' })]),
		createEl('td', { className: 'td', text: '192.168.31.0/24' }),
		createEl('td', { className: 'td', text: '-' }),
		createEl('td', { className: 'td', text: '0' }),
		createEl('td', { className: 'td', text: 'main' }),
		createEl('td', { className: 'td', text: 'kernel' })
	]);
	const r4Table = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [
			createEl('th', { text: '网络' }),
			createEl('th', { text: '目标' }),
			createEl('th', { text: 'IPv4 网关' }),
			createEl('th', { text: '跃点数' }),
			createEl('th', { text: '路由表' }),
			createEl('th', { text: '协议' })
		]),
		r4Row1,
		r4Row2
	]);

	const view = createEl('div', { id: 'view' }, [
		createEl('h2', { text: '路由' }),
		createEl('p', { text: '以下规则当前在系统上处于活动状态。' }),
		createEl('h3', { text: 'ARP' }),
		arpTable,
		createEl('h3', { text: '活动的 IPv4 路由' }),
		r4Table
	]);

	mountPage('admin-status-routes', view);

	const cards = view.querySelectorAll('.mf-routes-card');
	assert.equal(cards.length, 2);
	const controls = view.querySelector('.mf-fw-controls');
	assert.ok(controls);
	assert.equal(controls.querySelector('.mf-fw-count').textContent, '2 分组 · 3 条记录');

	// Collapse first card and verify toggle
	cards[0].querySelector(':scope > h3').click();
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), '1');

	// Search auto-expands collapsed ARP card when matched and hides non-matching rows
	const search = controls.querySelector('.mf-fw-search');
	search.value = '192.168.31.21';
	search.dispatchEvent({ type: 'input' });
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), null);
	assert.equal(cards[1].getAttribute('data-mf-status-hidden'), '1');
	assert.equal(arpRow1.getAttribute('data-mf-row-hidden'), null);
	assert.equal(controls.querySelector('.mf-fw-count').textContent, '命中 1 / 3 条');

	// Clearing search restores ARP manual collapsed state
	controls.querySelector('.mf-fw-search-clear').click();
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), '1');

	// Filter by interface 'wan'
	const wanChip = controls.querySelector('[data-group="iface"] button[data-value="wan"]');
	assert.ok(wanChip);
	wanChip.click();
	assert.equal(cards[0].getAttribute('data-mf-status-hidden'), '1');
	assert.equal(r4Row1.getAttribute('data-mf-row-hidden'), null);
	assert.equal(r4Row2.getAttribute('data-mf-row-hidden'), '1');
});

test('routes page assigns unique keys to incrementally added sections and toggles collapse independently', () => {
	const arpTable = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [createEl('th', { text: 'IPv4 地址' })]),
		createEl('tr', { className: 'tr' }, [createEl('td', { text: '192.168.1.2' })])
	]);
	const view = createEl('div', { id: 'view' }, [
		createEl('h3', { text: 'ARP' }),
		arpTable
	]);
	const dispatcher = mountPage('admin-status-routes', view, true);

	const v4Heading = createEl('h3', { text: '活动的 IPv4 路由' });
	const v4Table = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [createEl('th', { text: '目标' })]),
		createEl('tr', { className: 'tr' }, [createEl('td', { text: '0.0.0.0/0' })])
	]);
	view.appendChild(v4Heading);
	view.appendChild(v4Table);
	dispatcher.notify([{ type: 'childList', target: view, addedNodes: [v4Heading, v4Table] }], [view]);

	const cards = view.querySelectorAll('.mf-routes-card');
	assert.equal(cards.length, 2);
	assert.notEqual(cards[0].getAttribute('data-mf-section'), cards[1].getAttribute('data-mf-section'));

	// Collapse only the second card; first stays expanded
	cards[1].querySelector(':scope > h3').click();
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), null);
	assert.equal(cards[1].getAttribute('data-mf-collapsed'), '1');

	// Toggle all collapses both, then expands both
	const toggleAll = view.querySelector('.mf-fw-toggle-all');
	toggleAll.click();
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), '1');
	assert.equal(cards[1].getAttribute('data-mf-collapsed'), '1');
	assert.equal(toggleAll.textContent, '全部展开');

	toggleAll.click();
	assert.equal(cards[0].getAttribute('data-mf-collapsed'), null);
	assert.equal(cards[1].getAttribute('data-mf-collapsed'), null);
	assert.equal(toggleAll.textContent, '全部收起');
});

test('processes page wraps table in collapsible card with search, owner filter, kernel thread toggle, and CPU/MEM sorting', () => {
	function procRow(pid, owner, cmd, cpu, mem) {
		return createEl('tr', { className: 'tr' }, [
			createEl('td', { className: 'td', text: String(pid) }),
			createEl('td', { className: 'td', text: owner }),
			createEl('td', { className: 'td', text: cmd }),
			createEl('td', { className: 'td', text: `${cpu}%` }),
			createEl('td', { className: 'td', text: `${mem}%` }),
			createEl('td', { className: 'td' }, [createEl('button', { className: 'btn', text: '终止' })])
		]);
	}

	const p1 = procRow(2, 'root', '[kthreadd]', 0, 0);
	const p2 = procRow(100, 'dnsmasq', '/usr/sbin/dnsmasq -C /var/etc/dnsmasq.conf', 3, 2);
	const p3 = procRow(250, 'root', '/usr/sbin/uhttpd -f -h /www', 12, 8);
	const table = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [
			createEl('th', { text: 'PID' }),
			createEl('th', { text: '所有者' }),
			createEl('th', { text: '命令' }),
			createEl('th', { text: 'CPU 使用率 (%)' }),
			createEl('th', { text: '内存使用率 (%)' }),
			createEl('th', { text: '' })
		]),
		p1, p2, p3
	]);
	const view = createEl('div', { id: 'view' }, [
		createEl('h2', { text: '系统进程' }),
		createEl('div', { className: 'cbi-map-descr', text: '概览' }),
		table
	]);

	mountPage('admin-status-processes', view);

	const card = view.querySelector('.mf-proc-card');
	assert.ok(card);
	assert.equal(view.querySelector('.table'), table, 'original .table must remain queryable for native signal refresh');
	assert.equal(card.querySelector('.mf-fw-table-meta').textContent, '3 进程 · CPU 15% · 内存 10%');

	const controls = view.querySelector('.mf-fw-controls');

	// Sort by CPU descending -> p3 (12%), p2 (3%), p1 (0%)
	controls.querySelector('[data-group="sort"] button[data-value="cpu"]').click();
	const orderedAfterCpu = table.children.slice(1);
	assert.deepEqual(orderedAfterCpu, [p3, p2, p1]);

	// Hide kernel threads -> p1 hidden
	controls.querySelector('.mf-fw-traffic-chip').click();
	assert.equal(p1.getAttribute('data-mf-row-hidden'), '1');
	assert.equal(p2.getAttribute('data-mf-row-hidden'), null);
	assert.equal(controls.querySelector('.mf-fw-count').textContent, '命中 2 / 3 进程');

	// Filter by owner 'dnsmasq' -> only p2 visible
	controls.querySelector('[data-group="owner"] button[data-value="dnsmasq"]').click();
	assert.equal(p2.getAttribute('data-mf-row-hidden'), null);
	assert.equal(p3.getAttribute('data-mf-row-hidden'), '1');

	// Reset restores PID order and shows all rows
	controls.querySelector('.mf-fw-reset-btn').click();
	assert.equal(p1.getAttribute('data-mf-row-hidden'), null);
	assert.deepEqual(table.children.slice(1), [p1, p2, p3]);
});

test('routes & processes status card CSS uses #maincontent specificity to prevent h3 padding collapse', () => {
	const css = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/13-routes-and-connections.css',
		import.meta.url
	), 'utf8');

	assert.match(css, /#maincontent\s+\.mf-status-card\s*>\s*h3\.mf-fw-table-head\s*\{[\s\S]*?padding:\s*13px\s+18px;/);
});
