'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

// Shared rendering for the connection dialog and the standalone graph.
// Control state survives data refreshes. Each host owns its navigation and layout.
var el = dom.el;
var add = dom.add;

function formatStateLabel(entry) {
	var s = String(entry.state || '').toUpperCase();
	if (s === 'ESTABLISHED')
		return { text: '已建立', cls: 'ok' };
	if (s === 'ASSURED' || s === 'ACTIVE')
		return { text: '活跃', cls: 'ok' };
	if (s === 'TIME_WAIT' || s === 'CLOSE_WAIT' || s === 'FIN_WAIT' || s === 'LAST_ACK' || s === 'CLOSE')
		return { text: '等待关闭', cls: 'warn' };
	if (s === 'SYN_SENT' || s === 'SYN_RECV')
		return { text: '连接中', cls: 'info' };
	return { text: s || '活跃', cls: 'muted' };
}

function endpoint(ip, port) {
	return port == null ? ip : (String(ip).indexOf(':') >= 0 ? '[' + ip + ']' : ip) + ':' + port;
}

function createTable() {
	var header = el('tr'), body = el('tbody');
	['协议', '来源终端', '目标地址', '状态', '超时', '流量'].forEach(function(title, index) {
		header.appendChild(el('th', index >= 4 ? 'is-right' : '', title));
	});
	return { body: body, table: add(el('table', 'mf-table mf-cm-table'), [add(el('thead'), [header]), body]) };
}

// The first live row owns the cache. Replacing the table with a skeleton
// or empty state releases all detached rows without extra cleanup hooks.
var tableRows = new WeakMap();

function renderRows(tbody, entries) {
	// A snapshot may reuse its model objects. Keep a shallow copy per live
	// row and only touch the counters that actually changed on the next poll.
	var rows = tableRows.get(tbody.firstChild);
	if (!rows || tbody.childElementCount !== rows.length) {
		tbody.replaceChildren();
		rows = [];
	}
	while (rows.length > entries.length) rows.pop().tr.remove();
	for (var i = 0; i < entries.length; i++) {
		var e = entries[i], row = rows[i], old = row && row.data;
		if (old && old.proto === e.proto && old.state === e.state && old.service === e.service &&
			old.device_name === e.device_name && old.src_ip === e.src_ip && old.src_port === e.src_port &&
			old.dst_ip === e.dst_ip && old.dst_port === e.dst_port) {
			if (old.timeout !== e.timeout) {
				old.timeout = e.timeout;
				row.timeout.textContent = e.timeout == null ? '—' : e.timeout + ' 秒';
			}
			if (old.bytes !== e.bytes) {
				old.bytes = e.bytes;
				dom.setText(row.bytes, e.bytes > 0 ? core.bytes(e.bytes) : '—');
			}
			continue;
		}
		var tr = el('tr');
		var protoCls = e.proto === 'tcp' ? 'info' : (e.proto === 'udp' ? 'ok' : 'muted');
		var protoTd = add(el('td'), [el('span', 'mf-badge-sm ' + protoCls, String(e.proto || '').toUpperCase())]);
		var srcTd = add(el('td', 'mf-cm-src'), [
			el('strong', 'mf-cm-dev', e.device_name || e.src_ip),
			el('span', 'mf-cm-addr', endpoint(e.src_ip, e.src_port))
		]);
		var dstChildren = [el('span', 'mf-cm-addr-main', endpoint(e.dst_ip, e.dst_port))];
		if (e.service) dstChildren.push(el('span', 'mf-svc-tag', e.service));
		var dstTd = add(el('td', 'mf-cm-dst'), dstChildren);
		var st = formatStateLabel(e);
		var stateTd = add(el('td'), [el('span', 'mf-badge-sm ' + st.cls, st.text)]);
		var timeoutTd = el('td', 'is-right mf-cm-mono', e.timeout == null ? '—' : e.timeout + ' 秒');
		var bytesTd = el('td', 'is-right mf-cm-mono', e.bytes > 0 ? core.bytes(e.bytes) : '—');
		add(tr, [protoTd, srcTd, dstTd, stateTd, timeoutTd, bytesTd]);
		if (row) row.tr.replaceWith(tr);
		else tbody.appendChild(tr);
		rows[i] = { tr: tr, data: Object.assign({}, e), timeout: timeoutTd, bytes: bytesTd };
	}
	if (rows.length) tableRows.set(rows[0].tr, rows);
}

function buildGraphSkeleton() {
	var leftCol = el('div', 'mf-cg-skel-col');
	var rightCol = el('div', 'mf-cg-skel-col');
	var flowCol = el('div', 'mf-cg-skel-links');
	[leftCol, rightCol].forEach(function(column, index) {
		for (var i = 0; i < 4 + index; i++)
			column.appendChild(add(el('div', 'mf-cg-skel-node'), [
				el('span', 'mf-skel-bar mf-skel-sm'), el('span', 'mf-skel-bar mf-skel-xs')
			]));
	});
	for (var f = 0; f < 5; f++)
		flowCol.appendChild(el('span', 'mf-skel-bar mf-cg-skel-flow'));
	var wrap = add(el('div', 'mf-cg-skel-stage'), [leftCol, flowCol, rightCol]);
	wrap.setAttribute('aria-busy', 'true');
	wrap.setAttribute('aria-label', '正在读取实时连接');
	wrap.hidden = true;
	return wrap;
}

function makeSegment(label, items, selected, onChange, buttons) {
	var group = el('div', 'mf-seg');
	group.setAttribute('role', 'group');
	group.setAttribute('aria-label', label);
	items.forEach(function(item) {
		var button = el('button', 'mf-seg-btn', item[1]);
		button.type = 'button';
		dom.setPressed(button, item[0] === selected);
		button.onclick = function() {
			if (button.getAttribute('aria-pressed') === 'true') return;
			Array.from(group.children).forEach(function(b) { dom.setPressed(b, b === button); });
			onChange(item[0]);
		};
		if (buttons) buttons[item[0]] = button;
		group.appendChild(button);
	});
	return group;
}

function createControls(host, state, helpers, events) {
	var page = !!events.page;
	var buttons = {};
	var devChips = el('div', 'mf-cm-devices');
	var devices = add(el('div', 'mf-cm-dev-section' + (page ? ' mf-cg-page-devs' : '')), [
		el('div', 'mf-cm-sec-label', '设备'), devChips
	]);
	var search = el('input', 'mf-cm-search-input');
	search.type = 'search';
	search.placeholder = '设备名、IP 或端口';
	search.setAttribute('aria-label', '搜索设备名、IP 或端口');
	search.setAttribute('data-mf-slash-search', '1');
	search.autocomplete = 'off';
	search.spellcheck = false;
	search.oninput = function() {
		state.q = search.value.trim();
		sync();
		events.query();
	};
	var toggle = el('button', 'mf-btn mf-cm-filter-toggle');
	toggle.type = 'button';
	var reset = el('button', 'mf-btn mf-cm-filter-reset', '重置');
	reset.type = 'button';
	reset.setAttribute('aria-label', '重置筛选和图表选项');
	reset.onclick = function() {
		Object.assign(state, { ip: '', target: '', proto: 'all', status: 'all', q: '', scope: 'external', aggregate: 'ip', metric: 'rate' });
		search.value = '';
		sync();
		events.change(true);
		if (toggle.getClientRects().length) toggle.focus();
		else search.focus();
	};

	function segment(key, label, items) {
		buttons[key] = {};
		return makeSegment(label, items, state[key], function(value) {
			state[key] = value;
			var graphFilter = key === 'scope' || key === 'aggregate';
			if (graphFilter) state.target = '';
			sync();
			if (key === 'metric') events.metric();
			else events.change(graphFilter);
		}, buttons[key]);
	}
	var filters = add(el('div', 'mf-cm-filters'), [
		segment('proto', '协议', [['all', '全部'], ['tcp', 'TCP'], ['udp', 'UDP']]),
		segment('status', '连接状态', [['all', '全部状态'], ['established', '已建立'], ['connecting', '连接中'], ['closing', '等待关闭']]),
		reset
	]);
	var searchBox = add(el('div', 'mf-cm-search'), [helpers.icon('search', 'mf-cm-search-ico'), search]);
	var toolbar = add(el('div', 'mf-cm-toolbar' + (page ? ' mf-cg-page-toolbar' : '')), [filters, searchBox, toggle]);

	function tool(key, title, items) {
		return add(el('div', 'mf-cg-tool'), [el('span', 'mf-cg-tool-label', title), segment(key, title, items)]);
	}
	var graphTools = add(el('div', 'mf-cg-tools' + (page ? ' mf-cg-page-tools' : '')), [
		tool('aggregate', '聚合', [['ip', '目标 IP'], ['port', 'IP:端口'], ['subnet', '/24 网段']]),
		tool('metric', '线宽', [['rate', '按速率'], ['count', '按连接数'], ['bytes', '按流量']]),
		tool('scope', '范围', [['external', '仅外网'], ['all', '含内网']])
	]);
	var reorder = el('button', 'mf-btn mf-btn-sm mf-cg-reorder', '重新排序');
	reorder.type = 'button';
	dom.setTooltip(reorder, '按当前线宽指标排序', 'top');
	reorder.onclick = events.reorder;
	var actions = add(el('div', 'mf-cg-tool-actions'), [reorder]);
	graphTools.appendChild(actions);

	function expand(open) {
		host.classList.toggle('is-filtering', open);
		toggle.setAttribute('aria-expanded', String(open));
		sync();
	}
	toggle.onclick = function() { expand(!host.classList.contains('is-filtering')); };
	function sync() {
		var active = Number(state.proto !== 'all') + Number(state.status !== 'all')
			+ Number(state.scope !== 'external') + Number(state.aggregate !== 'ip') + Number(state.metric !== 'rate');
		var open = host.classList.contains('is-filtering');
		dom.setText(toggle, (open ? '收起' : '筛选') + (active ? ' ' + active : ''));
		toggle.classList.toggle('is-active', !!active || open);
		reset.hidden = !active && !state.ip && !state.q && !state.target;
		Object.keys(buttons).forEach(function(key) {
			Object.keys(buttons[key]).forEach(function(value) {
				dom.setPressed(buttons[key][value], value === state[key]);
			});
		});
	}

	// Reuse visible device buttons to preserve keyboard focus and the strip's scroll offset.
	var records = new Map();
	function updateDevices(data, total) {
		var devices = data.devices || [];
		var list = devices.slice(0, 14);
		var selected = String(state.ip || '').toLowerCase();
		function matches(device) {
			return !!selected && (String(device.ip || '').toLowerCase() === selected ||
				(device.is_router ? '__router__' : String(device.mac || '').toLowerCase()) === selected);
		}
		if (selected && devices.length > list.length && !list.some(matches)) {
			var current = devices.find(matches);
			if (current)
				list[list.length - 1] = current;
		}
		var maximum = Math.max.apply(null, [1].concat(list.map(function(d) { return d.count || 0; })));
		var keys = new Set();
		var cursor = devChips.firstChild;
		var previous = document.activeElement;
		[null].concat(list).forEach(function(d) {
			var key = d ? (d.is_router ? '__router__' : (d.mac || d.ip)) : '';
			if (key == null || keys.has(key)) return;
			keys.add(key);
			var record = records.get(key);
			if (!record) {
				var button = el('button', 'mf-cm-chip');
				button.type = 'button';
				var name = el('span', 'mf-cm-chip-name');
				var count = el('strong', 'mf-cm-chip-cnt');
				var fill = el('span', 'mf-cm-chip-bar-fill');
				var top = add(el('span', 'mf-cm-chip-top'), [name, count]);
				add(button, [top, add(el('span', 'mf-cm-chip-bar'), [fill])]);
				button.onclick = function() {
					state.ip = button.getAttribute('aria-pressed') === 'true' ? '' : key;
					state.target = '';
					events.change(true);
				};
				record = { button: button, top: top, name: name, count: count, fill: fill };
				records.set(key, record);
			}
			var title = d ? (d.name || d.ip || key) : '全部设备';
			var icon = d ? (d.icon || (d.is_router ? 'router' : helpers.guessIcon(title))) : 'devices';
			if (!record.icon || record.iconName !== icon) {
				if (record.icon) record.icon.remove();
				record.icon = helpers.icon(icon, 'mf-cm-chip-ico');
				record.iconName = icon;
				record.top.insertBefore(record.icon, record.name);
			}
			dom.setText(record.name, title);
			var count = Number(d ? d.count : total) || 0;
			dom.setText(record.count, count.toLocaleString());
			record.fill.style.width = (d ? Math.max(2, Math.round(100 * count / maximum)) : 100) + '%';
			var active = d ? matches(d) : !selected;
			dom.setPressed(record.button, active);
			if (d) dom.setTooltip(record.button, [title, d.ip, 'TCP ' + (d.tcp || 0), 'UDP ' + (d.udp || 0)].filter(Boolean).join(' · '), 'top');
			if (cursor === record.button) cursor = cursor.nextSibling;
			else devChips.insertBefore(record.button, cursor);
		});
		while (cursor) {
			var next = cursor.nextSibling;
			cursor.remove();
			cursor = next;
		}
		records.forEach(function(record, key) { if (!keys.has(key)) records.delete(key); });
		if (previous && previous !== document.activeElement && devChips.contains(previous))
			previous.focus({ preventScroll: true });
	}

	search.value = state.q;
	expand(false);
	return {
		search: search, toolbar: toolbar, devices: devices, chips: devChips, graphTools: graphTools, actions: actions,
		sync: sync, expand: expand, reset: reset.onclick, updateDevices: updateDevices
	};
}

// Serialize refreshes, including a close/reopen while an RPC is in flight.
// Filters invalidate stale replies immediately, even during search debounce.
function createMonitor(api, state, helpers, render, onError, onPause) {
	var active = false, paused = false, loading = false, pending = false;
	var timer, searchTimer, revision = 0;
	var pause = el('button', 'mf-btn mf-btn-sm mf-cm-pause');
	var refresh = el('button', 'mf-btn mf-btn-sm mf-cm-refresh');
	pause.type = refresh.type = 'button';
	refresh.setAttribute('aria-label', '刷新');
	add(refresh, [helpers.icon('refresh', 'mf-btn-ico'), el('span', '', '刷新')]);

	function updatePause() {
		var text = paused ? '继续刷新' : '暂停刷新';
		pause.replaceChildren(helpers.icon(paused ? 'play' : 'pause', 'mf-btn-ico'), el('span', '', text));
		pause.setAttribute('aria-label', text);
		pause.classList.toggle('is-paused', paused);
	}

	async function fetchData() {
		if (!active) return;
		clearTimeout(timer);
		if (loading) { pending = true; return; }
		loading = true;
		pending = false;
		var request = revision;
		refresh.classList.add('is-spinning');
		try {
			var data = await api.connections({
				ip: state.ip, proto: state.proto === 'all' ? '' : state.proto,
				state: state.status === 'all' ? '' : state.status, q: state.q,
				limit: 200, graph: state.aggregate, scope: state.scope, target: state.target
			});
			if (active && request === revision) {
				if (data && data.summary) render(data);
				else onError('连接数据暂不可用');
			}
		} catch (e) {
			if (active && request === revision) onError('读取连接失败：' + (e && e.message || e));
		} finally {
			loading = false;
			refresh.classList.remove('is-spinning');
			if (active && pending) fetchData();
			else if (active && !paused && !document.hidden) timer = setTimeout(fetchData, 3000);
		}
	}

	function visibility() {
		clearTimeout(timer);
		if (!document.hidden && !paused) fetchData();
	}
	function invalidate() {
		revision++;
		pending = false;
		clearTimeout(timer);
		clearTimeout(searchTimer);
	}
	refresh.onclick = fetchData;
	pause.onclick = function() {
		paused = !paused;
		updatePause();
		onPause();
		if (paused) clearTimeout(timer);
		else fetchData();
	};
	return {
		pause: pause, refresh: refresh, isPaused: function() { return paused; },
		fetch: fetchData,
		query: function(change) { invalidate(); searchTimer = setTimeout(change, 220); },
		change: function() { invalidate(); fetchData(); },
		start: function() {
			invalidate();
			active = true;
			paused = false;
			updatePause();
			document.addEventListener('visibilitychange', visibility);
			fetchData();
		},
		stop: function() {
			active = false;
			invalidate();
			document.removeEventListener('visibilitychange', visibility);
		}
	};
}

function footer(state, data, paused) {
	var shown = (data.entries || []).length;
	var matched = data.matched == null ? shown : data.matched;
	var count = state.view === 'list' && matched > shown ? '显示前 ' + shown + ' 条，共 ' + matched + ' 条' : '';
	var scope = data.graph ? (state.scope === 'all' ? '含内网' : '仅外网') : '未按范围筛选';
	var rate = data.graph && data.graph.accounting === false ? '速率不可用'
		: data.graph && data.graph.sampled === false ? '速率采样中' : '';
	return [paused ? '已暂停刷新' : '每 3 秒刷新', scope, count, rate].filter(Boolean).join(' · ');
}

return baseclass.extend({
	createMonitor: createMonitor, createTable: createTable,
	createControls: createControls, makeSegment: makeSegment,
	buildGraphSkeleton: buildGraphSkeleton, renderRows: renderRows, footer: footer
});
