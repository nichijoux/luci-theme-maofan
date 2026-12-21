import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const helpersSrc = readFileSync(new URL('../packages/luci-theme-maofan/src/theme/00-helpers.js', import.meta.url), 'utf8');

const mobileTablesSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/mobile-tables.js',
	import.meta.url
), 'utf8');

const statusPagesSrc = readFileSync(new URL(
	'../packages/luci-theme-maofan/src/theme/status-pages.js',
	import.meta.url
), 'utf8');

function createEl(tag, opts = {}, children = []) {
	const attrs = new Map();
	const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
	const el = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		id: opts.id || '',
		type: opts.type || '',
		value: opts.value || '',
		parentNode: null,
		get parentElement() { return this.parentNode; },
		children: [],
		childNodes: [],
		get firstChild() { return this.childNodes[0] || null; },
		dataset: {},
		_text: opts.text || '',
		classList: {
			add(...names) { names.forEach(n => classes.add(n)); },
			remove(...names) { names.forEach(n => classes.delete(n)); },
			contains(name) { return classes.has(name); }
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
			child.parentNode = this;
			this.childNodes.push(child);
			if (child.nodeType === 1)
				this.children.push(child);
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
		matches(selector) {
			return matchAny(this, selector);
		},
		closest(selector) {
			let cur = this;
			while (cur) {
				if (matchAny(cur, selector))
					return cur;
				cur = cur.parentNode;
			}
			return null;
		},
		querySelector(selector) {
			return queryAll(this, selector)[0] || null;
		},
		querySelectorAll(selector) {
			return queryAll(this, selector);
		}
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
		if (name === 'type') {
			if (val !== undefined && el.type !== val) return false;
			if (val === undefined && !el.type) return false;
		} else {
			if (!el.hasAttribute(name)) return false;
			if (val !== undefined && el.getAttribute(name) !== val) return false;
		}
	}

	for (const neg of nots) {
		if (matchSimple(el, neg))
			return false;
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
			if (!cur || cur === root && !matchSimple(cur, parentSel))
				return false;
			if (!matchSimple(cur, parentSel))
				return false;
			idx -= 2;
		} else {
			const ancSel = op;
			let found = null;
			let p = cur.parentNode;
			while (p) {
				if (matchSimple(p, ancSel)) {
					found = p;
					break;
				}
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

function tokenizeSelector(sel) {
	return sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/).filter(Boolean);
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
						if (matchSimple(child, step))
							next.push(child);
					}
				}
				frontier = next;
			}
			for (const hit of frontier) {
				if (!seen.has(hit)) {
					seen.add(hit);
					results.push(hit);
				}
			}
		} else {
			const tokens = tokenizeSelector(sel);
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

function runMobileTables(page, container, translations = {}) {
	const body = createEl('body', { attrs: { 'data-page': page } }, [container]);
	const document = { body, createElement: tag => createEl(tag) };
	const fn = new Function('document', 'MutationObserver', 'requestAnimationFrame', 'window',
		`${helpersSrc}\n${mobileTablesSrc}\nreturn mountThemeMobileTables;`
	)(document, undefined, cb => cb(), { _: label => translations[label] || label });
	let scan;
	fn(cb => { scan = cb; scan(container); });
	return () => scan(container);
}

function runStatusPages(page, container) {
	const body = createEl('body', { attrs: { 'data-page': page } }, [container]);
	const document = { body, createElement: tag => createEl(tag) };
	const fn = new Function('document', 'MutationObserver', 'requestAnimationFrame',
		`${helpersSrc}\n${statusPagesSrc}\nreturn mountThemeStatusPages;`
	)(document, undefined, cb => cb());
	fn(cb => cb(container));
}

test('assoclist combined RX/TX rate uses 2-col rate-pair flow, network badge inlines, and MAC/signal stay paired', () => {
	const signalCell = createEl('div', { className: 'td' }, [
		createEl('span', { className: 'ifacebadge', text: '-44 dBm' }, [createEl('br')])
	]);
	const rateWrap = createEl('span', {}, [
		createEl('span', { text: '72.0 Mbit/s, 20 MHz, MCS 7, Short GI' }),
		createEl('br'),
		createEl('span', { text: '6.0 Mbit/s, 20 MHz' })
	]);
	const rateCell = createEl('div', { className: 'td' }, [rateWrap]);
	const row = createEl('div', { className: 'tr' }, [
		createEl('div', { className: 'td' }, [createEl('span', { className: 'ifacebadge', text: '主设备 "MIAX3000T-2.4G" (ra0)' })]),
		createEl('div', { className: 'td', text: 'FA:9C:41:11:15:F0' }),
		createEl('div', { className: 'td', text: 'OnePlus-Ace-5.lan (192.168.31.21, 2409:8a62:320:e5e0:10ec:b684:c6a5:84dc)' }),
		signalCell,
		rateCell
	]);
	const table = createEl('div', { id: 'wifi_assoclist_table', className: 'table assoclist' }, [
		createEl('div', { className: 'tr table-titles' }, [
			createEl('div', { className: 'th', text: '网络' }),
			createEl('div', { className: 'th', text: 'MAC 地址' }),
			createEl('div', { className: 'th', text: '主机' }),
			createEl('div', { className: 'th', text: '信号 / 噪声' }),
			createEl('div', { className: 'th', text: '接收速率 / 发送速率' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-status-overview', main);

	assert.equal(table.getAttribute('data-mf-table'), 'cards');
	assert.equal(row.children[0].getAttribute('data-mf-span'), 'full');
	assert.equal(row.children[0].getAttribute('data-mf-inline-kv'), '1');
	assert.equal(row.children[1].getAttribute('data-mf-span'), null);
	assert.equal(row.children[2].getAttribute('data-mf-span'), 'full');
	assert.equal(row.children[2].getAttribute('data-mf-inline-kv'), null);
	assert.equal(row.children[3].getAttribute('data-mf-span'), null);
	assert.equal(row.children[4].getAttribute('data-mf-span'), 'full');
	assert.equal(rateWrap.classList.contains('mf-rule-flow'), true);
	assert.equal(rateWrap.classList.contains('mf-rate-pair'), true);
	assert.equal(rateWrap.children.length, 2);
	assert.equal(rateWrap.children.every(c => c.classList.contains('mf-rule-part')), true);
});

test('startup table gives priority narrow span, script wide span, and multi-button action bar', () => {
	const row = createEl('div', { className: 'tr' }, [
		createEl('div', { className: 'td', text: '00' }),
		createEl('div', { className: 'td', text: 'sysfixtime' }),
		createEl('div', { className: 'td' }, [
			createEl('div', {}, [
				createEl('button', { className: 'cbi-button cbi-button-positive', text: '已启用' }),
				createEl('button', { className: 'cbi-button', text: '启动' }),
				createEl('button', { className: 'cbi-button', text: '重启' }),
				createEl('button', { className: 'cbi-button', text: '停止' })
			])
		])
	]);
	const table = createEl('div', { className: 'table' }, [
		createEl('div', { className: 'tr table-titles' }, [
			createEl('div', { className: 'th', text: '启动优先级' }),
			createEl('div', { className: 'th', text: '启动脚本' }),
			createEl('div', { className: 'th', text: '' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-system-startup', main);

	assert.equal(row.children[0].getAttribute('data-mf-span'), 'narrow');
	assert.equal(row.children[1].getAttribute('data-mf-span'), 'wide');
	assert.equal(row.children[2].getAttribute('data-mf-span'), 'full');
	assert.equal(row.children[2].getAttribute('data-mf-action-cell'), 'multi');
});

test('processes table places 3 signal buttons in a single 3-column row without duplicate titles', () => {
	const row = createEl('div', { className: 'tr' }, [
		createEl('div', { className: 'td', text: '1234' }),
		createEl('div', { className: 'td', text: 'root' }),
		createEl('div', { className: 'td', text: '/usr/sbin/uhttpd -f -h /www -r ImmortalWrt' }),
		createEl('div', { className: 'td', text: '0%' }),
		createEl('div', { className: 'td', text: '1%' }),
		createEl('div', { className: 'td' }, [createEl('button', { className: 'btn', text: '挂起' })]),
		createEl('div', { className: 'td' }, [createEl('button', { className: 'btn', text: '终止' })]),
		createEl('div', { className: 'td' }, [createEl('button', { className: 'btn', text: '强制终止' })])
	]);
	const table = createEl('div', { className: 'table' }, [
		createEl('div', { className: 'tr table-titles' }, [
			createEl('div', { className: 'th', text: 'PID' }),
			createEl('div', { className: 'th', text: '所有者' }),
			createEl('div', { className: 'th', text: '命令' }),
			createEl('div', { className: 'th', text: 'CPU' }),
			createEl('div', { className: 'th', text: '内存' }),
			createEl('div', { className: 'th', text: '挂起' }),
			createEl('div', { className: 'th', text: '终止' }),
			createEl('div', { className: 'th', text: '强制终止' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-status-processes', main);

	assert.equal(row.children[2].getAttribute('data-mf-span'), 'full');
	for (const idx of [5, 6, 7]) {
		assert.equal(row.children[idx].getAttribute('data-mf-span'), 'third');
		assert.equal(row.children[idx].getAttribute('data-mf-btn-tile'), '1');
		assert.equal(row.children[idx].getAttribute('data-mf-hide-title'), '1');
	}
});

test('orphan half-width cells and whitespace-only cells leave no blank half-rows', () => {
	const row = createEl('div', { className: 'tr' }, [
		createEl('div', { className: 'td', text: 'MyPhone' }),
		createEl('div', { className: 'td', text: '192.168.31.21' }),
		createEl('div', { className: 'td', text: 'FA:9C:41:11:15:F0' }),
		createEl('div', { className: 'td', text: '11h 45m 20s' }),
		createEl('div', { className: 'td', text: '   ' })
	]);
	const table = createEl('div', { id: 'lease_status_table', className: 'table' }, [
		createEl('div', { className: 'tr table-titles' }, [
			createEl('div', { className: 'th', text: '主机名' }),
			createEl('div', { className: 'th', text: 'IPv4 地址' }),
			createEl('div', { className: 'th', text: 'MAC 地址' }),
			createEl('div', { className: 'th', text: '剩余租期' }),
			createEl('div', { className: 'th', text: '备注' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-status-overview', main);

	assert.equal(row.children[0].getAttribute('data-mf-span'), 'full');
	assert.equal(row.children[1].getAttribute('data-mf-span'), null);
	assert.equal(row.children[2].getAttribute('data-mf-span'), null);
	assert.equal(row.children[3].getAttribute('data-mf-span'), 'full');
	assert.equal(row.children[4].getAttribute('data-mf-empty'), '1');
});

test('firewall status toolbar is tagged for mobile layout and direct table target gets pill', () => {
	const toolbar = createEl('div', { className: 'right' }, [
		createEl('button', { className: 'btn', text: '隐藏空链' }),
		createEl('button', { className: 'btn', text: '显示原始计数器' }),
		createEl('button', { className: 'btn', text: '复位计数器' }),
		createEl('button', { className: 'btn', text: '重启防火墙' })
	]);
	const targetCell = createEl('td', { text: 'ACCEPT' });
	const table = createEl('table', { className: 'table' }, [
		createEl('tr', { className: 'table-titles' }, [
			createEl('th', { text: 'Pkts.' }),
			createEl('th', { text: '目标' })
		]),
		createEl('tr', {}, [
			createEl('td', { text: '314.17 K' }),
			targetCell
		])
	]);
	const view = createEl('div', { id: 'view' }, [
		createEl('h2', { text: '防火墙状态' }),
		toolbar,
		table
	]);

	runStatusPages('admin-status-iptables', view);

	assert.equal(toolbar.classList.contains('mf-fw-toolbar'), true);
	assert.equal(targetCell.dataset.mfTargetPill, 'ACCEPT');
	assert.equal(targetCell.children[0].classList.contains('tone-ok'), true);
});

test('mobile card CSS spans row data-title headers full width and keeps default span at zero specificity', () => {
	const mobileCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/07-mobile-layout.css',
		import.meta.url
	), 'utf8');

	assert.match(mobileCss, /\.tr\.cbi-section-table-row\[data-title\]::before[\s\S]*?grid-column:\s*1\s*\/\s*-1/);
	assert.match(mobileCss, /:where\(\.table\[data-mf-table="cards"][\s\S]*?>\s*:where\(\.td,\s*td\)\s*\{\s*grid-column:\s*span 6;/);
});

test('firewall _match cell groups <br>-separated clauses into fluid rule parts and drops empty trailing clause', () => {
	const txt = s => ({ nodeType: 3, textContent: s, parentNode: null });
	const small = createEl('small', {}, [
		txt('入站 '), createEl('var', { text: 'IPv4' }), txt(', 协议 '), createEl('var', { text: 'UDP' }),
		createEl('br'),
		txt('来自 '), createEl('span', { className: 'zonebadge', text: 'wan' }),
		createEl('br'),
		txt('到 '), createEl('span', { className: 'zonebadge', text: '此设备' }), txt(', 端口 '), createEl('var', { text: '68' }),
		createEl('br'),
		txt('   ')
	]);
	const matchCell = createEl('div', { className: 'td cbi-value-field', attrs: { 'data-name': '_match' } }, [small]);
	const row = createEl('div', { className: 'tr cbi-section-table-row', attrs: { 'data-title': 'Allow-DHCP-Renew' } }, [
		matchCell,
		createEl('div', { className: 'td', text: '接受 入站' }),
		createEl('div', { className: 'td' }, [createEl('input', { type: 'checkbox' })])
	]);
	const table = createEl('div', { id: 'cbi-firewall-rule', className: 'table cbi-section-table' }, [
		createEl('div', { className: 'tr cbi-section-table-titles named' }, [
			createEl('div', { className: 'th', text: '匹配规则' }),
			createEl('div', { className: 'th', text: '操作' }),
			createEl('div', { className: 'th', text: '启用' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-network-firewall-rules', main);

	assert.equal(small.classList.contains('mf-rule-flow'), true);
	assert.equal(small.getAttribute('data-mf-rule-flow'), '1');
	assert.equal(small.children.length, 3);
	assert.equal(small.children.every(c => c.classList.contains('mf-rule-part')), true);
	assert.equal(matchCell.getAttribute('data-mf-span'), 'full');
});

test('generic <br>-separated cells in any card table wrap in child flow span without mutating td display', () => {
	const txt = s => ({ nodeType: 3, textContent: s, parentNode: null });
	const multiLineCell = createEl('div', { className: 'td' }, [
		txt('TCP 443'), createEl('br'),
		txt('UDP 443'), createEl('br'),
		txt('   ')
	]);
	const checkCell = createEl('div', { className: 'td' }, [createEl('input', { type: 'checkbox' })]);
	const row = createEl('div', { className: 'tr' }, [
		createEl('div', { className: 'td', text: 'Node-A' }),
		createEl('div', { className: 'td', text: 'Running' }),
		multiLineCell,
		checkCell
	]);
	const table = createEl('div', { className: 'table' }, [
		createEl('div', { className: 'tr table-titles' }, [
			createEl('div', { className: 'th', text: '名称' }),
			createEl('div', { className: 'th', text: '状态' }),
			createEl('div', { className: 'th', text: '监听端口' }),
			createEl('div', { className: 'th', text: '启用' })
		]),
		row
	]);
	const main = createEl('div', { id: 'maincontent' }, [table]);

	runMobileTables('admin-services-custom', main);

	assert.equal(multiLineCell.classList.contains('mf-rule-flow'), false);
	assert.equal(multiLineCell.children.length, 1);
	assert.equal(multiLineCell.children[0].classList.contains('mf-rule-flow'), true);
	assert.equal(multiLineCell.children[0].children.length, 2);
	assert.equal(multiLineCell.getAttribute('data-mf-span'), 'full');
	assert.equal(checkCell.getAttribute('data-mf-span'), 'full');
	assert.equal(checkCell.getAttribute('data-mf-inline-kv'), '1');
});

test('class-based leases tables and 2-col KV tables tag short rows inline while keeping long/progressbar rows vertical', () => {
	const leaseRow = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td', text: 'MyPhone' }),
		createEl('td', { className: 'td', text: '192.168.31.21' }),
		createEl('td', { className: 'td', text: 'FA:9C:41:11:15:F0' }),
		createEl('td', { className: 'td', text: '11h 45m 20s' })
	]);
	const leaseTable = createEl('table', { className: 'table leases' }, [
		createEl('tr', { className: 'tr table-titles' }, [
			createEl('th', { className: 'th', text: '主机名' }),
			createEl('th', { className: 'th', text: 'IPv4 地址' }),
			createEl('th', { className: 'th', text: 'MAC 地址' }),
			createEl('th', { className: 'th', text: '剩余租期' })
		]),
		leaseRow
	]);

	const shortKvRow = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td', text: '内核版本' }),
		createEl('td', { className: 'td', text: '5.4.281' })
	]);
	const longKvRow = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td', text: '固件版本' }),
		createEl('td', { className: 'td', text: 'ImmortalWrt 21.02-SNAPSHOT r12345-abcdef1234 / LuCI' })
	]);
	const barKvRow = createEl('tr', { className: 'tr' }, [
		createEl('td', { className: 'td', text: '可用内存' }),
		createEl('td', { className: 'td' }, [createEl('div', { className: 'cbi-progressbar', text: '120 MiB / 256 MiB' })])
	]);
	const kvTable = createEl('table', { className: 'table' }, [shortKvRow, longKvRow, barKvRow]);

	const main = createEl('div', { id: 'maincontent' }, [leaseTable, kvTable]);
	runMobileTables('admin-status-overview', main);

	assert.equal(leaseRow.children[0].getAttribute('data-mf-span'), 'full');
	assert.equal(leaseRow.children[0].getAttribute('data-mf-inline-kv'), '1');
	assert.equal(leaseRow.children[3].getAttribute('data-mf-span'), 'full');
	assert.equal(leaseRow.children[3].getAttribute('data-mf-inline-kv'), '1');

	assert.equal(kvTable.getAttribute('data-mf-table'), 'kv');
	assert.equal(shortKvRow.getAttribute('data-mf-kv-inline'), '1');
	assert.equal(longKvRow.getAttribute('data-mf-kv-inline'), null);
	assert.equal(barKvRow.getAttribute('data-mf-kv-inline'), null);
});

test('status network/wireless itemlist <br> blocks convert to fluid flow while tooltips stay untouched', () => {
	const txt = s => ({ nodeType: 3, textContent: s, parentNode: null });
	const bodyList = createEl('span', {}, [
		createEl('strong', { text: '信道:' }), txt(' 36 (5.180 GHz)'),
		createEl('br'),
		createEl('strong', { text: '比特率:' }), txt(' 1200 Mbit/s'),
		createEl('br')
	]);
	const tooltipList = createEl('span', {}, [
		createEl('strong', { text: 'Type:' }), txt(' Ethernet'),
		createEl('br'),
		createEl('strong', { text: 'MAC:' }), txt(' AA:BB:CC:DD:EE:FF')
	]);
	const netTable = createEl('div', { className: 'network-status-table' }, [
		createEl('div', { className: 'ifacebox' }, [
			createEl('div', { className: 'ifacebox-body' }, [
				bodyList,
				createEl('span', { className: 'cbi-tooltip ifacebadge large' }, [tooltipList])
			])
		])
	]);
	const main = createEl('div', { id: 'maincontent' }, [netTable]);

	runMobileTables('admin-status-overview', main);

	assert.equal(bodyList.classList.contains('mf-rule-flow'), true);
	assert.equal(bodyList.classList.contains('mf-itemlist-flow'), true);
	assert.equal(bodyList.children.length, 2);
	assert.equal(tooltipList.classList.contains('mf-rule-flow'), false);
});

test('action buttons strip trailing ellipsis from 配置.../配置… and keep PC network actions horizontal', () => {
	const cfgBtn1 = createEl('button', { className: 'btn cbi-button cbi-button-edit', text: '配置...' });
	const cfgBtn2 = createEl('button', { className: 'btn cbi-button cbi-button-edit', text: '配置…' });
	const cfgBtnEn = createEl('button', { className: 'btn cbi-button cbi-button-edit', text: 'Configure…' });
	const resetBtn = createEl('button', { className: 'btn cbi-button cbi-button-remove', text: '复位' });
	const view = createEl('div', { id: 'view' }, [
		createEl('div', { className: 'td cbi-section-actions' }, [
			createEl('div', {}, [cfgBtn1, cfgBtn2, cfgBtnEn, resetBtn])
		])
	]);

	runStatusPages('admin-network-network', view);

	assert.equal(cfgBtn1.textContent, '配置');
	assert.equal(cfgBtn2.textContent, '配置');
	assert.equal(cfgBtnEn.textContent, 'Configure');
	assert.equal(resetBtn.textContent, '复位');

	const netCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/05-network.css',
		import.meta.url
	), 'utf8');
	assert.doesNotMatch(netCss, /\.cbi-section-actions\s*>\s*div\s*\{[^}]*flex-wrap:\s*wrap/);
});

test('named table headers never curve first-child .th away from ::before and flush card headers stay square', () => {
	const formsCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/02-cbi-forms.css',
		import.meta.url
	), 'utf8');
	const statusCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/10-status.css',
		import.meta.url
	), 'utf8');
	const routesCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/13-routes-and-connections.css',
		import.meta.url
	), 'utf8');

	assert.match(formsCss, /\.table \.tr\.cbi-section-table-titles:not\(\.named\) > \.th:first-child/);
	assert.match(formsCss, /\.table \.tr\.cbi-section-table-titles\.named > \.th:first-child[\s\S]*?border-radius:\s*0;/);
	assert.match(formsCss, /\.cbi-section-table-descr\.named::before\s*\{[\s\S]*?background:\s*transparent;/);
	assert.match(formsCss, /\.cbi-section-table-row\[data-title\]::before\s*\{[\s\S]*?vertical-align:\s*middle;/);
	assert.match(statusCss, /\[data-chain\] > table\.table tr\.table-titles > :is\(th, \.th\)\s*\{[\s\S]*?border-radius:\s*0;/);
	assert.match(routesCss, /\.mf-status-card > :is\(table\.table, \.table\) :is\(tr, \.tr\)\.table-titles > :is\(th, \.th\)\s*\{[\s\S]*?border-radius:\s*0;/);
});

test('generic rule lists still flow horizontally', () => {
	const fwCss = readFileSync(new URL(
		'../packages/luci-theme-maofan/src/cascade/06-firewall-and-overlays.css',
		import.meta.url
	), 'utf8');
	assert.match(fwCss, /\.mf-rule-flow:not\(\.td\):not\(td\)\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-wrap:\s*wrap;/);
	assert.match(fwCss, /\.mf-rule-flow > \.mf-rule-part\s*\{[\s\S]*?display:\s*inline-block;/);
});

test('interface states group translated labels and repeated addresses after a LuCI poll', () => {
	const txt = s => ({ nodeType: 3, textContent: s, parentNode: null });
	const item = (label, value) => createEl('span', { className: 'nowrap' }, [
		createEl('strong', { text: label + ': ' }), txt(value)
	]);
	const pending = createEl('a', { text: '接口有待应用的更改' });
	const ifaceDiv = createEl('div', {}, [
		item('运行时间', '3d 14h'), createEl('br'),
		item('接收', '43.19 GB'), createEl('br'),
		item('IPv4', '192.168.31.1/24'), createEl('br'),
		item('IPv6', '2409:8a62:320:e5e0::1/60'), createEl('br'),
		item('IPv6', 'fdc4:6a08:f070::1/60'), createEl('br'), pending
	]);
	const main = createEl('div', { id: 'maincontent' }, [
		createEl('div', { id: 'cbi-network-interface' }, [
			createEl('div', { className: 'td', attrs: { 'data-name': '_ifacestat' } }, [ifaceDiv])
		])
	]);

	const rescan = runMobileTables('admin-network-network', main, { Uptime: '运行时间', RX: '接收' });
	const layout = ifaceDiv.children[0];
	assert.deepEqual(layout.children.map(group => group.getAttribute('data-group')), ['connection', 'traffic', 'address', 'notes']);
	assert.equal(layout.children[2].children.length, 4);
	assert.equal(layout.children[3].children[0].children[0], pending);
	rescan();
	assert.equal(ifaceDiv.children[0], layout);

	ifaceDiv.textContent = '';
	const stopping = createEl('em', { text: '正在停止接口' });
	ifaceDiv.appendChild(stopping);
	rescan();
	assert.equal(ifaceDiv.children[0], stopping);

	ifaceDiv.textContent = '';
	ifaceDiv.appendChild(item('IPv6-PD', 'fdc4:6a08:f070::/60'));
	rescan();
	assert.equal(ifaceDiv.children[0].children[0].getAttribute('data-group'), 'address');
});
