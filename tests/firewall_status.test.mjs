import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const helpersSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/00-helpers.js', import.meta.url
), 'utf8');

const firewallStatusSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme-pages/firewall-status.js',
	import.meta.url
), 'utf8');

const statusPagesSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/status-pages.js',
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
		style: {},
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
		removeAttribute(name) {
			attrs.delete(name);
		},
		appendChild(child) {
			if (child.nodeType === 11) {
				for (const node of [...child.childNodes]) this.appendChild(node);
				return child;
			}
			if (child.parentNode) child.parentNode.removeChild(child);
			child.parentNode = this;
			this.childNodes.push(child);
			if (child.nodeType === 1)
				this.children.push(child);
			return child;
		},
		replaceChildren(...nodes) {
			for (const child of [...this.childNodes]) this.removeChild(child);
			for (const node of nodes) this.appendChild(node);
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

function makeRuleRow(pkts, target, proto, inDev, opts, comment, isJump = false) {
	const targetNode = isJump
		? createEl('span', { className: 'target jump', text: target })
		: null;
	return createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td' }, [createEl('div', { attrs: { 'data-value': String(pkts) }, text: String(pkts) })]),
		createEl('td', { className: 'td', text: pkts > 0 ? '12.5 KB' : '0 B' }),
		createEl('td', { className: 'td', text: isJump ? '' : target }, targetNode ? [targetNode] : []),
		createEl('td', { className: 'td', text: proto }),
		createEl('td', { className: 'td', text: inDev }),
		createEl('td', { className: 'td', text: '*' }),
		createEl('td', { className: 'td', text: '0.0.0.0/0' }),
		createEl('td', { className: 'td', text: '0.0.0.0/0' }),
		createEl('td', { className: 'td', text: opts }),
		createEl('td', { className: 'td', text: comment })
	]);
}

function makeChain(tableKey, chainName, rows) {
	const table = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'tr table-titles' }, [
			createEl('th', { text: 'Pkts.' }),
			createEl('th', { text: '流量' }),
			createEl('th', { text: '目标' }),
			createEl('th', { text: '协议' }),
			createEl('th', { text: '入站' }),
			createEl('th', { text: '出站' }),
			createEl('th', { text: '源地址' }),
			createEl('th', { text: '目标地址' }),
			createEl('th', { text: '选项' }),
			createEl('th', { text: '注释' })
		]),
		...rows
	]);
	const h4 = createEl('h4', { id: `rule_${tableKey.toLowerCase()}_${chainName}` }, [
		createEl('em', { text: chainName }),
		createEl('span', { className: 'references', text: '(1 引用)' })
	]);
	return createEl('div', { attrs: { 'data-chain': chainName, 'data-empty': String(rows.length === 0) } }, [h4, table]);
}

function buildFirewallFixture(bridge = false) {
	const inputRow1 = makeRuleRow(120, 'ACCEPT', 'tcp', 'wan', 'dpt:443', 'Allow-HTTPS');
	const inputRow2 = makeRuleRow(0, 'zone_wan_input', 'all', 'wan', '-', 'Jump-WAN', true);
	const inputChain = makeChain('ipv4-Filter', 'INPUT', [inputRow1, inputRow2]);

	const wanRow1 = makeRuleRow(0, 'DROP', 'udp', 'wan', 'dpt:53', 'Drop-WAN-DNS');
	const wanChain = makeChain('ipv4-Filter', 'zone_wan_input', [wanRow1]);

	const filterTable = createEl('div', { attrs: { 'data-table': 'ipv4-Filter' } }, [
		createEl('h3', { text: '表: Filter' }),
		createEl('div', {}, [inputChain, wanChain])
	]);

	const natRow1 = makeRuleRow(55, 'MASQUERADE', 'all', '*', '-', 'NAT-LAN');
	const natChain = makeChain('ipv4-NAT', 'POSTROUTING', [natRow1]);
	const natTable = createEl('div', { attrs: { 'data-table': 'ipv4-NAT' } }, [
		createEl('h3', { text: '表: NAT' }),
		createEl('div', {}, [natChain])
	]);

	const ipv4Tab = createEl('div', { attrs: { 'data-tab': 'iptables', 'data-tab-active': 'true' } }, [
		filterTable,
		natTable
	]);
	const toolbar = createEl('div', { className: 'right' }, [
		createEl('button', { className: 'cbi-button', attrs: { 'data-hide-empty': 'false' }, text: '隐藏空链' }),
		createEl('button', { className: 'cbi-button', attrs: { 'data-raw-counters': 'false' }, text: '显示原始计数器' }),
		createEl('button', { className: 'cbi-button', text: '复位计数器' }),
		createEl('button', { className: 'cbi-button', text: '重启防火墙' })
	]);
	const tabWrap = createEl('div', {}, [
		createEl('ul', { className: 'cbi-tabmenu' }),
		ipv4Tab
	]);
	const view = createEl('div', { id: 'view' }, [
		createEl('h2', { text: '防火墙状态' }),
		toolbar,
		tabWrap
	]);

	const body = createEl('body', { attrs: { 'data-page': 'admin-status-iptables' } }, [view]);
	const document = {
		body,
		createElement: tag => createEl(tag),
		createDocumentFragment() { return Object.assign(createEl('fragment'), { nodeType: 11 }); },
		getElementById(id) { return queryAll(body, `#${id}`)[0] || null; }
	};

	function UnexpectedObserver() { throw new Error('page modules must use shared subscriptions'); }
	const runtime = new Function('document', `${helpersSrc}\nreturn { normalizeText, setAttrIfChanged, removeAttrIfPresent, setTextIfChanged, setStatusCardCollapsed, createSvgIcon, THEME_ICON_PATHS };`)(document);
	let registered;
	runtime.registerPage = (key, mount) => { assert.equal(key, 'firewall-status'); registered = mount; };
	const mountFw = bridge
		? new Function('window', 'document', 'requestAnimationFrame', 'setTimeout',
			`(function() { "use strict"; ${firewallStatusSrc}\n})();`)(
			{ __mfThemeRuntime: runtime }, document, cb => cb(), cb => cb()) || registered
		: new Function('document', 'MutationObserver', 'requestAnimationFrame', 'setTimeout',
			`"use strict";\n${helpersSrc}\n${firewallStatusSrc}\nreturn mountThemeFirewallStatus;`
		)(document, UnexpectedObserver, cb => cb(), cb => cb());
	const mountStatus = new Function('document', 'MutationObserver', 'requestAnimationFrame',
		`${helpersSrc}\n${statusPagesSrc}\nreturn mountThemeStatusPages;`
	)(document, undefined, cb => cb());

	let onBatch;
	let onRoot;
	mountFw((cb, batch) => { onRoot = cb; onBatch = batch; cb(view); });
	mountStatus(cb => cb(view));

	return {
		notify(records, roots = [view]) { roots.forEach(onRoot); onBatch(records, roots); },
		view, toolbar, tabWrap, ipv4Tab,
		filterTable, natTable, inputChain, wanChain, natChain,
		inputRow1, inputRow2, wanRow1, natRow1
	};
}

test('firewall standalone IIFE registers and uses runtime helpers', () => {
	const fx = buildFirewallFixture(true);
	assert.equal(fx.view.querySelectorAll('.mf-fw-controls').length, 1);
	assert.equal(fx.view.querySelector('.mf-fw-count').textContent, '2 表 · 3 链 · 4 规则');
});

test('firewall shared batches update affected cards and preserve one controls bar', () => {
	const fx = buildFirewallFixture();
	const controls = fx.tabWrap.querySelector('.mf-fw-controls');
	const badge = controls.querySelector('.mf-fw-count');
	const table = fx.inputChain.querySelector('table');
	const row = makeRuleRow(3, 'ACCEPT', 'tcp', 'lan', '', 'new rule');
	table.appendChild(row);

	fx.notify([{ type: 'childList', target: fx.toolbar, addedNodes: [] }]);
	assert.equal(badge.textContent, '2 表 · 3 链 · 4 规则', 'unrelated toolbar changes are ignored');
	fx.notify([{ type: 'childList', target: table, addedNodes: [row] }], [table, fx.view]);
	assert.equal(badge.textContent, '2 表 · 3 链 · 5 规则');
	assert.equal(fx.view.querySelectorAll('.mf-fw-controls').length, 1);

	controls.querySelector('.mf-fw-search').value = 'new rule';
	controls.querySelector('.mf-fw-search').dispatchEvent({ type: 'input' });
	row.children[9].textContent = 'changed rule';
	fx.notify([{ type: 'characterData', target: row.children[9] }]);
	assert.equal(badge.textContent, '命中 0 / 5 规则');
});

test('firewall tables and chains expand/collapse cleanly without breaking native structure or toolbar detection', () => {
	const fx = buildFirewallFixture();

	const controls = fx.tabWrap.querySelector('.mf-fw-controls');
	assert.ok(controls, 'controls bar should be mounted inside tabWrap');
	assert.equal(controls.nextElementSibling, fx.ipv4Tab, 'controls should sit directly before first data-tab');
	assert.equal(fx.toolbar.classList.contains('mf-fw-toolbar'), true);
	assert.equal(controls.querySelector('.mf-fw-toolbar'), null, 'filter chip groups must not be tagged as native toolbar');

	const filterHead = fx.filterTable.querySelector(':scope > h3');
	assert.equal(filterHead.getAttribute('aria-expanded'), 'true');
	assert.equal(filterHead.querySelector('.mf-fw-table-meta').textContent, '2 链 · 3 规则');
	assert.equal(fx.filterTable.lastElementChild.children.length, 2, 'tdiv.lastElementChild must remain chains container');

	// Collapse Filter table
	filterHead.click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), '1');
	assert.equal(filterHead.getAttribute('aria-expanded'), 'false');

	// Re-expand Filter table
	filterHead.click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), null);
	assert.equal(filterHead.getAttribute('aria-expanded'), 'true');

	// Collapse single chain; clicking .references inside h4 must NOT toggle collapse
	const inputHead = fx.inputChain.querySelector(':scope > h4');
	const refsSpan = inputHead.querySelector('.references');
	refsSpan.click();
	assert.equal(fx.inputChain.getAttribute('data-mf-collapsed'), null);

	inputHead.click();
	assert.equal(fx.inputChain.getAttribute('data-mf-collapsed'), '1');
	assert.equal(inputHead.getAttribute('aria-expanded'), 'false');
	assert.equal(inputHead.nextElementSibling.tagName, 'TABLE', 'h4.nextElementSibling must remain TABLE');

	// Global collapse all / expand all
	const toggleAll = controls.querySelector('.mf-fw-toggle-all');
	assert.equal(toggleAll.textContent, '全部收起');
	toggleAll.click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), '1');
	assert.equal(fx.natTable.getAttribute('data-mf-collapsed'), '1');
	assert.equal(toggleAll.textContent, '全部展开');

	toggleAll.click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), null);
	assert.equal(fx.natTable.getAttribute('data-mf-collapsed'), null);
	assert.equal(fx.inputChain.getAttribute('data-mf-collapsed'), null);
});

test('firewall search, table filter, target filter, and traffic filter auto-expand matches and restore manual collapse', () => {
	const fx = buildFirewallFixture();
	const controls = fx.view.querySelector('.mf-fw-controls');
	const search = controls.querySelector('.mf-fw-search');
	const countBadge = controls.querySelector('.mf-fw-count');

	// Manually collapse Filter first
	fx.filterTable.querySelector(':scope > h3').click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), '1');

	// Multi-keyword search matches HTTPS rule in Filter and auto-expands Filter
	search.value = 'wan 443';
	search.dispatchEvent({ type: 'input' });

	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), null, 'matching collapsed table should auto-expand during search');
	assert.equal(fx.filterTable.getAttribute('data-mf-fw-hidden'), null);
	assert.equal(fx.natTable.getAttribute('data-mf-fw-hidden'), '1');
	assert.equal(fx.inputRow1.getAttribute('data-mf-fw-row-hidden'), null);
	assert.equal(fx.inputRow2.getAttribute('data-mf-fw-row-hidden'), '1');
	assert.equal(fx.wanChain.getAttribute('data-mf-fw-hidden'), '1');
	assert.equal(countBadge.textContent, '命中 1 / 4 规则');

	// Clearing search restores Filter's manual collapsed state
	controls.querySelector('.mf-fw-search-clear').click();
	assert.equal(fx.filterTable.getAttribute('data-mf-collapsed'), '1');
	assert.equal(fx.natTable.getAttribute('data-mf-fw-hidden'), null);
	assert.equal(countBadge.textContent, '2 表 · 3 链 · 4 规则');

	// Target filter: DROP -> only wanRow1
	const dropChip = controls.querySelector('[data-group="target"] button[data-value="DROP"]');
	dropChip.click();
	assert.equal(fx.wanRow1.getAttribute('data-mf-fw-row-hidden'), null);
	assert.equal(fx.inputRow1.getAttribute('data-mf-fw-row-hidden'), '1');
	assert.equal(fx.natTable.getAttribute('data-mf-fw-hidden'), '1');
	assert.equal(countBadge.textContent, '命中 1 / 4 规则');

	// Combine DROP + onlyTraffic -> 0 matches shows empty state banner
	const trafficChip = controls.querySelector('.mf-fw-traffic-chip');
	trafficChip.click();
	const emptyBanner = fx.ipv4Tab.querySelector('.mf-fw-empty-state');
	assert.equal(emptyBanner.hidden, false);
	assert.equal(countBadge.textContent, '命中 0 / 4 规则');

	// Reset button restores everything
	controls.querySelector('.mf-fw-reset-btn').click();
	assert.equal(emptyBanner.hidden, true);
	assert.equal(countBadge.textContent, '2 表 · 3 链 · 4 规则');

	// Table filter: NAT only
	const natChip = controls.querySelector('[data-group="table"] button[data-value="nat"]');
	natChip.click();
	assert.equal(fx.filterTable.getAttribute('data-mf-fw-hidden'), '1');
	assert.equal(fx.natTable.getAttribute('data-mf-fw-hidden'), null);
	assert.equal(fx.natRow1.getAttribute('data-mf-fw-row-hidden'), null);
});

test('firewall groups update together, keep stable chips on counter refresh and recover after controls replacement', () => {
	const fx = buildFirewallFixture();
	const controls = fx.view.querySelector('.mf-fw-controls');
	const group = controls.querySelector('[data-group="table"]');
	assert.equal(group.getAttribute('role'), 'group');
	assert.equal(group.getAttribute('aria-label'), '按表筛选');
	const initial = [...group.children];
	fx.notify([{ type: 'characterData', target: fx.inputRow1.children[0] }]);
	assert.deepEqual(group.children, initial, 'polling must preserve chip identity and keyboard focus');

	let replacements = 0;
	const replace = group.replaceChildren;
	group.replaceChildren = function(...nodes) { replacements++; replace.apply(this, nodes); };
	const extra = createEl('div', { attrs: { 'data-table': 'ipv4-Raw' } }, [
		createEl('h3', { text: 'Raw' }), createEl('div')
	]);
	fx.ipv4Tab.appendChild(extra);
	fx.notify([{ type: 'childList', target: fx.ipv4Tab, addedNodes: [extra] }]);
	assert.equal(replacements, 1);
	assert.deepEqual(group.children.map(button => button.textContent), ['全部表', 'Filter', 'NAT', 'Raw']);
	assert.equal(controls.querySelector('[data-group="target"]').children.length, 5);

	controls.parentNode.removeChild(controls);
	fx.notify([{ type: 'childList', target: fx.view, addedNodes: [] }]);
	assert.deepEqual(fx.view.querySelector('[data-group="table"]').children.map(button => button.textContent),
		['全部表', 'Filter', 'NAT', 'Raw'], 'recreated controls must rebuild an unchanged table signature');
});

test('firewall keyboard collapse synchronizes accessibility and ignores held keys and nested links', () => {
	const fx = buildFirewallFixture();
	const head = fx.inputChain.querySelector(':scope > h4');
	const table = head.nextElementSibling;
	let prevented = false;
	head.dispatchEvent({ type: 'keydown', key: ' ', preventDefault() { prevented = true; } });
	assert.equal(prevented, true);
	assert.equal(head.getAttribute('aria-expanded'), 'false');
	assert.equal(table.getAttribute('aria-hidden'), 'true');
	assert.equal(table.inert, true);
	head.dispatchEvent({ type: 'keydown', key: ' ', repeat: true });
	assert.equal(head.getAttribute('aria-expanded'), 'false');
	head.dispatchEvent({ type: 'keydown', key: 'Enter' });
	assert.equal(head.getAttribute('aria-expanded'), 'true');
	assert.equal(table.getAttribute('aria-hidden'), null);
	assert.equal(table.inert, false);

	const link = createEl('a', { text: 'native link' });
	head.appendChild(link);
	prevented = false;
	link.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() { prevented = true; } });
	assert.equal(prevented, false);
	assert.equal(head.getAttribute('aria-expanded'), 'true');
});

test('clicking a jump target auto-expands collapsed destination table and chain', () => {
	const fx = buildFirewallFixture();

	// Collapse destination chain zone_wan_input
	fx.wanChain.querySelector(':scope > h4').click();
	assert.equal(fx.wanChain.getAttribute('data-mf-collapsed'), '1');

	// Click jump link in INPUT row 2 pointing to zone_wan_input
	const jumpLink = fx.inputRow2.querySelector('span.jump');
	jumpLink.click();
	assert.equal(fx.wanChain.getAttribute('data-mf-collapsed'), null);
	assert.equal(fx.wanChain.querySelector(':scope > h4').getAttribute('aria-expanded'), 'true');
	assert.equal(fx.wanChain.querySelector('table').inert, false);
});

test('firewall table header CSS beats #maincontent h3 padding reset and uses MaoFan segmented controls', () => {
	const statusCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/10-status.css',
		import.meta.url
	), 'utf8');

	assert.match(statusCss, /#maincontent\s+\[data-table\]\s*>\s*h3\.mf-fw-table-head\s*\{[\s\S]*?padding:\s*13px\s+18px;/);
	assert.match(statusCss, /#maincontent\s+\.mf-fw-seg\s*\{[\s\S]*?border-radius:\s*10px;/);
	assert.match(statusCss, /#maincontent\s+input\.mf-fw-search\s*\{[\s\S]*?padding:\s*0\s+32px\s+0\s+34px;/);
});
