'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.connections_graph as connectionsGraph';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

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

function createConnectionsModal(hostRoot, api, helpers, callbacks) {
	var isOpen = false;
	var paused = false;
	var loading = false;
	var initialLoading = false;
	var pending = false;
	var revision = 0;
	var lastData = null;
	var resetGraph = true;
	var previousFocus = null;
	var returnDevice = null;
	var timer = null;
	var searchTimer = null;
	var state = { ip: '', proto: 'all', status: 'all', q: '', view: 'graph', aggregate: 'ip', metric: 'rate', scope: 'external', target: '' };

	var backdrop = el('div', 'mf-overlay-backdrop mf-modal-backdrop mf-connections-backdrop');
	backdrop.style.display = 'none';
	var modal = el('div', 'mf-modal mf-connections-modal');
	modal.setAttribute('role', 'dialog');
	modal.setAttribute('aria-modal', 'true');
	modal.setAttribute('aria-label', '实时连接监控');

	// Header
	var totalPill = el('span', 'mf-pill-muted', '共 — 条');
	var pauseBtn = el('button', 'mf-btn mf-btn-sm');
	pauseBtn.type = 'button';
	var refreshBtn = el('button', 'mf-btn mf-btn-sm');
	refreshBtn.type = 'button';
	add(refreshBtn, [helpers.icon('refresh', 'mf-btn-ico'), el('span', '', '刷新')]);
	var closeBtn = el('button', 'mf-icon-btn');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));

	var standaloneLink = el('a', 'mf-btn mf-btn-sm mf-cg-standalone', '独立页面 ↗');
	dom.setTooltip(standaloneLink, '在独立全屏页面中查看完整连接关系图', 'top');
	function syncStandaloneHref() {
		var baseUrl = (api && api.urls && api.urls.connectionsGraph) || '/cgi-bin/luci/admin/status/connections_graph';
		var params = [];
		if (state.ip) params.push('ip=' + encodeURIComponent(state.ip));
		if (state.proto && state.proto !== 'all') params.push('proto=' + encodeURIComponent(state.proto));
		if (state.status && state.status !== 'all') params.push('state=' + encodeURIComponent(state.status));
		if (state.q) params.push('q=' + encodeURIComponent(state.q));
		if (state.aggregate && state.aggregate !== 'ip') params.push('graph=' + encodeURIComponent(state.aggregate));
		if (state.scope && state.scope !== 'external') params.push('scope=' + encodeURIComponent(state.scope));
		standaloneLink.href = params.length ? (baseUrl + (baseUrl.indexOf('?') >= 0 ? '&' : '?') + params.join('&')) : baseUrl;
	}
	syncStandaloneHref();

	var backDeviceBtn = el('button', 'mf-btn mf-btn-sm mf-cm-back-btn', '');
	backDeviceBtn.type = 'button';
	backDeviceBtn.style.display = 'none';
	backDeviceBtn.onclick = function() {
		var mac = returnDevice && returnDevice.mac;
		close();
		if (mac && callbacks && typeof callbacks.onReturnDevice === 'function')
			callbacks.onReturnDevice(mac);
	};

	var viewButtons = {};
	var viewSwitch = makeSegment('视图', [['graph', '关系图'], ['list', '连接列表']], state.view, function(value) {
		state.view = value;
		updateView();
	}, viewButtons);
	var header = add(el('div', 'mf-modal-head'), [
		add(el('div', 'mf-modal-title-wrap'), [
			backDeviceBtn,
			helpers.icon('link', 'mf-card-ico'),
			el('h3', '', '实时连接监控'),
			totalPill
		]),
		add(el('div', 'mf-modal-actions'), [viewSwitch, standaloneLink, pauseBtn, refreshBtn, closeBtn])
	]);

	// 4 protocol summary mini-cards
	function makeSummaryBox(title) {
		var val = el('div', 'mf-cm-val', '—');
		var sub = el('div', 'mf-cm-sub', '');
		var box = add(el('div', 'mf-cm-box'), [el('div', 'mf-cm-label', title), val, sub]);
		return { box: box, val: val, sub: sub };
	}
	var tcpBox = makeSummaryBox('TCP 连接');
	var udpBox = makeSummaryBox('UDP 连接');
	var otherBox = makeSummaryBox('其他协议');
	var poolBox = makeSummaryBox('连接池占用');
	var poolFill = el('div', 'mf-bar-fill mf-bar-down');
	var poolBar = add(el('div', 'mf-bar-track mf-cm-bar'), [poolFill]);
	poolBox.box.insertBefore(poolBar, poolBox.sub);

	var summaryRow = add(el('div', 'mf-cm-summary'), [
		tcpBox.box, udpBox.box, otherBox.box, poolBox.box
	]);

	// Device ranking chips
	var devChipsWrap = el('div', 'mf-cm-devices');
	var devSection = add(el('div', 'mf-cm-dev-section'), [
		el('div', 'mf-cm-sec-label', '按终端聚合 · 点击筛选'),
		devChipsWrap
	]);

	// Filters & search bar
	var protoSeg = el('div', 'mf-seg');
	var protoBtns = {};
	[['all', '全部'], ['tcp', 'TCP'], ['udp', 'UDP']].forEach(function(item) {
		var b = el('button', 'mf-seg-btn' + (item[0] === 'all' ? ' is-active' : ''), item[1]);
		b.type = 'button';
		b.onclick = function() {
			state.proto = item[0];
			updateFilterButtons();
			changeFilter();
		};
		protoBtns[item[0]] = b;
		protoSeg.appendChild(b);
	});

	var stateSeg = el('div', 'mf-seg');
	var stateBtns = {};
	[['all', '全部状态'], ['established', '已建立'], ['connecting', '连接中'], ['closing', '等待关闭']].forEach(function(item) {
		var b = el('button', 'mf-seg-btn' + (item[0] === 'all' ? ' is-active' : ''), item[1]);
		b.type = 'button';
		b.onclick = function() {
			state.status = item[0];
			updateFilterButtons();
			changeFilter();
		};
		stateBtns[item[0]] = b;
		stateSeg.appendChild(b);
	});

	var searchInput = el('input', 'mf-cm-search-input');
	searchInput.type = 'search';
	searchInput.placeholder = '搜索设备名、IP 或端口…';
	searchInput.oninput = function() {
		state.q = searchInput.value.trim();
		revision++;
		clearTimeout(searchTimer);
		searchTimer = setTimeout(changeFilter, 220);
	};
	var searchBox = add(el('div', 'mf-cm-search'), [
		helpers.icon('search', 'mf-cm-search-ico'),
		searchInput
	]);

	var toolbar = add(el('div', 'mf-cm-toolbar'), [
		add(el('div', 'mf-cm-filters'), [protoSeg, stateSeg]),
		searchBox
	]);

	searchInput.setAttribute('aria-label', '搜索设备名、IP 或端口');
	var targetNote = el('span', 'mf-cm-target-note');
	var clearTarget = el('button', 'mf-btn mf-btn-sm', '清除下钻');
	clearTarget.type = 'button';
	clearTarget.onclick = function() {
		state.ip = '';
		state.target = '';
		changeFilter();
		searchInput.focus({ preventScroll: true });
	};
	var targetFilter = add(el('div', 'mf-cm-target-filter'), [targetNote, clearTarget]);
	var graph = connectionsGraph.create(helpers, function(selection) {
		if (selection.ip != null) state.ip = selection.ip;
		if (selection.target != null) state.target = selection.target;
		if (selection.list) state.view = 'list';
		updateView();
		changeFilter();
		if (selection.list) clearTarget.focus({ preventScroll: true });
	});
	var graphTools = add(el('div', 'mf-cg-tools'), [
		makeTool('聚合', [['ip', '目标 IP'], ['port', 'IP:端口'], ['subnet', '/24 网段']], 'aggregate'),
		makeTool('粗细', [['rate', '按速率'], ['count', '按连接数'], ['bytes', '按流量']], 'metric'),
		makeTool('范围', [['external', '仅外网'], ['all', '含内网']], 'scope')
	]);
	var expanded = false;
	var reorder = el('button', 'mf-btn mf-btn-sm mf-cg-reorder', '重新排序');
	reorder.type = 'button';
	dom.setTooltip(reorder, '按当前粗细指标重新排序；自动刷新保留现有节点位置', 'top');
	reorder.onclick = function() {
		resetGraph = true;
		if (lastData) renderGraph(lastData);
	};
	var expandBtn = el('button', 'mf-btn mf-btn-sm mf-cg-expand', '放大画布');
	expandBtn.type = 'button';
	expandBtn.setAttribute('aria-pressed', 'false');
	dom.setTooltip(expandBtn, '收起上方统计与筛选区，为关系图腾出更大高度', 'top');
	expandBtn.onclick = function() {
		expanded = !expanded;
		updateExpandBtn();
	};
	graphTools.appendChild(add(el('div', 'mf-cg-tool-actions'), [reorder, expandBtn]));

	// Connections table
	var table = el('table', 'mf-table mf-cm-table');
	var theadRow = el('tr');
	['协议', '来源终端', '目标地址', '状态', '超时', '流量'].forEach(function(t, idx) {
		theadRow.appendChild(el('th', idx >= 4 ? 'is-right' : '', t));
	});
	table.appendChild(add(el('thead'), [theadRow]));
	var tbody = el('tbody');
	table.appendChild(tbody);
	var tableWrap = add(el('div', 'mf-cm-table-wrap'), [table]);

	var footerNote = el('div', 'mf-cm-footer', '正在读取实时连接…');

	function buildGraphSkeleton() {
		var leftCol = el('div', 'mf-cg-skel-col');
		var rightCol = el('div', 'mf-cg-skel-col');
		var flowCol = el('div', 'mf-cg-skel-links');
		for (var s = 0; s < 4; s++) {
			leftCol.appendChild(add(el('div', 'mf-cg-skel-node'), [
				el('span', 'mf-skel-bar mf-skel-sm'),
				el('span', 'mf-skel-bar mf-skel-xs')
			]));
		}
		for (var t = 0; t < 4; t++) {
			rightCol.appendChild(add(el('div', 'mf-cg-skel-node'), [
				el('span', 'mf-skel-bar mf-skel-sm'),
				el('span', 'mf-skel-bar mf-skel-xs')
			]));
		}
		for (var f = 0; f < 4; f++)
			flowCol.appendChild(el('span', 'mf-skel-bar mf-cg-skel-flow'));
		var wrap = add(el('div', 'mf-cg-skel-stage'), [leftCol, flowCol, rightCol]);
		wrap.setAttribute('aria-busy', 'true');
		wrap.setAttribute('aria-label', '正在读取实时连接');
		wrap.hidden = true;
		return wrap;
	}

	function renderTableSkeleton() {
		var widths = ['44px', '72%', '80%', '54px', '42px', '56px'];
		var rows = [];
		for (var r = 0; r < 5; r++) {
			var tr = el('tr', 'mf-cm-skel-row');
			for (var c = 0; c < 6; c++) {
				var td = el('td');
				var bar = el('span', 'mf-skel-bar mf-cm-skel-cell');
				bar.style.width = widths[c];
				td.appendChild(bar);
				tr.appendChild(td);
			}
			rows.push(tr);
		}
		tbody.replaceChildren.apply(tbody, rows);
	}

	var graphSkelEl = buildGraphSkeleton();

	var modalBody = add(el('div', 'mf-cm-body'), [summaryRow, devSection, toolbar, targetFilter, graphTools, graphSkelEl, graph.root, tableWrap]);
	add(modal, [header, modalBody, footerNote]);
	backdrop.appendChild(modal);
	hostRoot.appendChild(backdrop);
	updateView();

	function makeSegment(label, items, selected, onChange, buttons) {
		var group = el('div', 'mf-seg');
		group.setAttribute('role', 'group');
		group.setAttribute('aria-label', label);
		items.forEach(function(item) {
			var button = el('button', 'mf-seg-btn', item[1]);
			button.type = 'button';
			button.classList.toggle('is-active', item[0] === selected);
			button.setAttribute('aria-pressed', String(item[0] === selected));
			button.onclick = function() {
				Array.from(group.children).forEach(function(b) {
					b.classList.toggle('is-active', b === button);
					b.setAttribute('aria-pressed', String(b === button));
				});
				onChange(item[0]);
			};
			if (buttons) buttons[item[0]] = button;
			group.appendChild(button);
		});
		return group;
	}

	function makeTool(label, items, key) {
		return add(el('div', 'mf-cg-tool'), [el('span', 'mf-cg-tool-label', label), makeSegment(label, items, state[key], function(value) {
			state[key] = value;
			if (key === 'metric') {
				if (lastData) renderGraph(lastData);
			} else {
				state.target = '';
				changeFilter();
			}
		})]);
	}

	function renderGraph(data) {
		if (data.graph) graph.draw(data.graph, state.metric, resetGraph);
		else graph.unavailable();
		resetGraph = false;
	}

	function updateExpandBtn() {
		setText(expandBtn, expanded ? '显示概览' : '放大画布');
		expandBtn.classList.toggle('is-active', expanded);
		expandBtn.setAttribute('aria-pressed', String(expanded));
		modal.classList.toggle('is-graph-expanded', expanded && state.view === 'graph');
	}

	function updateView() {
		var isGraph = state.view === 'graph';
		modal.classList.toggle('is-graph-view', isGraph);
		tableWrap.hidden = isGraph;
		graphSkelEl.hidden = !(isGraph && initialLoading);
		graph.root.hidden = !isGraph || initialLoading;
		graphTools.hidden = !isGraph;
		updateExpandBtn();
		Object.keys(viewButtons).forEach(function(key) {
			viewButtons[key].classList.toggle('is-active', state.view === key);
			viewButtons[key].setAttribute('aria-pressed', String(state.view === key));
		});
		if (lastData) {
			if (isGraph) renderGraph(lastData);
			updateFooter(lastData);
		}
	}

	function changeFilter() {
		revision++;
		resetGraph = true;
		syncStandaloneHref();
		targetFilter.hidden = !state.target && !state.ip;
		var source = lastData && lastData.graph && (lastData.graph.devices || []).find(function(n) { return n.key === state.ip; });
		setText(targetNote, [state.ip ? '终端：' + (source ? source.name || source.ip : state.ip) : '', state.target ? '目标：' + state.target : ''].filter(Boolean).join(' · '));
		fetchData();
	}

	function updateFooter(data) {
		var entries = data.entries || [];
		var statusNote = paused ? '已暂停自动刷新' : '每 3 秒自动刷新';
		var countNote = state.view === 'graph' && data.graph ? '聚合 ' + (data.matched || 0) + ' 条匹配连接'
			: data.matched > entries.length ? '匹配 ' + data.matched + ' 条，显示前 ' + entries.length + ' 条'
			: '共显示 ' + entries.length + ' 条匹配连接';
		var rateNote = data.graph && data.graph.accounting === false ? ' · 连接流量计数不可用，速率不可用'
			: data.graph && data.graph.sampled === false ? ' · 等待下一次采样计算速率' : '';
		var scopeNote = data.graph ? (state.scope === 'all' ? '含内网' : '仅外网') : '兼容列表，未按范围过滤';
		setText(footerNote, statusNote + ' · ' + countNote + ' · ' + scopeNote + rateNote);
	}

	modal.onkeydown = function(event) {
		var tag = event.target && event.target.tagName;
		var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
		if (event.key === 'Escape') {
			event.preventDefault();
			if (typing && searchInput.value) {
				searchInput.value = '';
				state.q = '';
				changeFilter();
				return;
			}
			close();
			return;
		}
		if (event.key === 'Tab') {
			var focusable = Array.from(modal.querySelectorAll('button,a[href],input,[tabindex="0"]')).filter(function(n) { return n.getClientRects().length && !n.disabled; });
			var first = focusable[0], last = focusable[focusable.length - 1];
			if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
			else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
			return;
		}
		if (typing || event.ctrlKey || event.metaKey || event.altKey)
			return;
		var key = String(event.key || '').toLowerCase();
		if (event.key === '/') {
			event.preventDefault();
			searchInput.focus({ preventScroll: true });
		} else if (key === 'g') {
			event.preventDefault();
			state.view = state.view === 'graph' ? 'list' : 'graph';
			updateView();
		} else if (key === 'r') {
			event.preventDefault();
			fetchData();
		} else if (event.key === ' ' && tag !== 'BUTTON' && tag !== 'A') {
			event.preventDefault();
			pauseBtn.click();
		}
	};

	function updatePauseBtn() {
		pauseBtn.replaceChildren(
			helpers.icon(paused ? 'play' : 'pause', 'mf-btn-ico'),
			el('span', '', paused ? '继续刷新' : '暂停刷新')
		);
		pauseBtn.classList.toggle('is-paused', paused);
	}
	updatePauseBtn();

	function updateFilterButtons() {
		protoSeg.setAttribute('role', 'group');
		protoSeg.setAttribute('aria-label', '协议筛选');
		stateSeg.setAttribute('role', 'group');
		stateSeg.setAttribute('aria-label', '连接状态筛选');
		Object.keys(protoBtns).forEach(function(k) {
			protoBtns[k].classList.toggle('is-active', state.proto === k);
			protoBtns[k].setAttribute('aria-pressed', String(state.proto === k));
		});
		Object.keys(stateBtns).forEach(function(k) {
			stateBtns[k].classList.toggle('is-active', state.status === k);
			stateBtns[k].setAttribute('aria-pressed', String(state.status === k));
		});
	}

	pauseBtn.onclick = function() {
		paused = !paused;
		updatePauseBtn();
		if (lastData) updateFooter(lastData);
		if (paused) {
			clearTimeout(timer);
		} else {
			fetchData();
		}
	};

	refreshBtn.onclick = function() {
		fetchData();
	};

	closeBtn.onclick = close;
	dom.dismissOnBackdrop(backdrop, modal, close);

	function setInitialLoading(active) {
		initialLoading = active;
		modal.classList.toggle('is-initial-loading', active);
		if (active) {
			setText(footerNote, '正在读取实时连接…');
			setText(totalPill, '共 — 条');
			[tcpBox, udpBox, otherBox, poolBox].forEach(function(box) {
				setText(box.val, '—');
				setText(box.sub, '');
			});
			poolFill.style.width = '0%';
			var skChips = [];
			for (var i = 0; i < 5; i++)
				skChips.push(el('span', 'mf-skel-bar mf-cm-chip-skel'));
			devChipsWrap.replaceChildren.apply(devChipsWrap, skChips);
			renderTableSkeleton();
		}
		updateView();
	}

	function showLoadError(message) {
		if (!lastData) {
			devChipsWrap.replaceChildren();
			var cell = el('td', 'mf-note', message);
			cell.colSpan = 6;
			tbody.replaceChildren(add(el('tr', 'mf-cm-empty-row'), [cell]));
			graph.unavailable(message);
			setInitialLoading(false);
		}
		setText(footerNote, message);
	}

	function renderData(data) {
		if (initialLoading)
			setInitialLoading(false);
		lastData = data;
		var globalSum = data.summary || {};
		var sum = data.filtered_summary || globalSum;
		var total = sum.total || 0;
		var max = globalSum.max || 0;
		setText(totalPill, '共 ' + total.toLocaleString() + ' 条');

		setText(tcpBox.val, (sum.tcp || 0).toLocaleString());
		setText(tcpBox.sub, '已建立 ' + (sum.tcp_established || 0) + ' · 等待关闭 ' + (sum.tcp_closing || 0));

		setText(udpBox.val, (sum.udp || 0).toLocaleString());
		setText(udpBox.sub, '活跃会话 ' + (sum.udp_assured || 0));

		setText(otherBox.val, (sum.other || 0).toLocaleString());
		setText(otherBox.sub, 'ICMP / 其他');

		var poolTotal = globalSum.total || 0;
		var pct = max > 0 ? Math.min(100, (poolTotal / max) * 100) : 0;
		setText(poolBox.val, pct < 1 && pct > 0 ? pct.toFixed(1) + '%' : Math.round(pct) + '%');
		poolFill.style.width = Math.max(pct > 0 ? 2 : 0, pct).toFixed(1) + '%';
		setText(poolBox.sub, poolTotal.toLocaleString() + ' / ' + max.toLocaleString());

		// Render device chips
		var chips = [];
		var allChip = el('button', 'mf-cm-chip' + (!state.ip ? ' is-active' : ''));
		allChip.type = 'button';
		var allBarFill = el('span', 'mf-cm-chip-bar-fill');
		allBarFill.style.width = '100%';
		add(allChip, [
			add(el('span', 'mf-cm-chip-top'), [
				helpers.icon('devices', 'mf-cm-chip-ico'),
				el('span', 'mf-cm-chip-name', '全部设备'),
				el('strong', 'mf-cm-chip-cnt', poolTotal.toLocaleString())
			]),
			add(el('span', 'mf-cm-chip-bar'), [allBarFill])
		]);
		allChip.onclick = function() {
			state.ip = '';
			changeFilter();
		};
		chips.push(allChip);

		var devices = data.devices || [];
		var maxDevCnt = devices.length ? Math.max(1, devices[0].count) : 1;
		devices.slice(0, 14).forEach(function(d) {
			var targetKey = d.is_router ? '__router__' : (d.mac || d.ip);
			var active = state.ip && (
				state.ip === targetKey ||
				state.ip === d.ip ||
				(d.mac && state.ip.toLowerCase() === d.mac.toLowerCase())
			);
			var chip = el('button', 'mf-cm-chip' + (active ? ' is-active' : ''));
			chip.type = 'button';
			dom.setTooltip(chip, d.name + ' (' + d.ip + ') · TCP ' + d.tcp + ' / UDP ' + d.udp, 'top');
			var icName = d.icon || (d.is_router ? 'router' : helpers.guessIcon(d.name));
			var barFill = el('span', 'mf-cm-chip-bar-fill');
			barFill.style.width = Math.max(8, Math.round((d.count / maxDevCnt) * 100)) + '%';
			add(chip, [
				add(el('span', 'mf-cm-chip-top'), [
					helpers.icon(icName, 'mf-cm-chip-ico'),
					el('span', 'mf-cm-chip-name', d.name),
					el('strong', 'mf-cm-chip-cnt', d.count + ' 条')
				]),
				add(el('span', 'mf-cm-chip-bar'), [barFill])
			]);
			chip.onclick = function() {
				state.ip = active ? '' : targetKey;
				changeFilter();
			};
			chips.push(chip);
		});
		devChipsWrap.replaceChildren.apply(devChipsWrap, chips);

		// Render connection rows
		var entries = data.entries || [];
		if (!entries.length) {
			var emptyRow = el('tr', 'mf-cm-empty-row');
			var hasFilters = !!(state.ip || state.proto !== 'all' || state.status !== 'all' || state.q || state.target);
			var td = el('td', 'mf-note');
			td.colSpan = 6;
			var emptyChildren = [el('span', '', hasFilters ? '当前筛选条件下没有活跃连接' : '暂无活跃网络连接')];
			if (hasFilters) {
				var resetAllBtn = el('button', 'mf-btn mf-btn-xs mf-cm-empty-reset', '重置全部筛选');
				resetAllBtn.type = 'button';
				resetAllBtn.onclick = function() {
					state.ip = '';
					state.proto = 'all';
					state.status = 'all';
					state.q = '';
					state.target = '';
					searchInput.value = '';
					updateFilterButtons();
					changeFilter();
				};
				emptyChildren.push(resetAllBtn);
			}
			td.appendChild(add(el('div', 'mf-cm-empty-box'), emptyChildren));
			emptyRow.appendChild(td);
			tbody.replaceChildren(emptyRow);
		} else {
			var rows = entries.map(function(e) {
				var tr = el('tr');
				var protoCls = e.proto === 'tcp' ? 'info' : (e.proto === 'udp' ? 'ok' : 'muted');
				var protoTd = add(el('td'), [el('span', 'mf-badge-sm ' + protoCls, String(e.proto || '').toUpperCase())]);

				var srcAddr = endpoint(e.src_ip, e.src_port);
				var srcTd = add(el('td', 'mf-cm-src'), [
					el('strong', 'mf-cm-dev', e.device_name || e.src_ip),
					el('span', 'mf-cm-addr', srcAddr)
				]);

				var dstAddr = endpoint(e.dst_ip, e.dst_port);
				var dstChildren = [el('span', 'mf-cm-addr-main', dstAddr)];
				if (e.service)
					dstChildren.push(el('span', 'mf-svc-tag', e.service));
				var dstTd = add(el('td', 'mf-cm-dst'), dstChildren);

				var st = formatStateLabel(e);
				var stateTd = add(el('td'), [el('span', 'mf-badge-sm ' + st.cls, st.text)]);

				var timeoutTd = el('td', 'is-right mf-cm-mono', e.timeout + 's');
				var bytesTd = el('td', 'is-right mf-cm-mono', e.bytes > 0 ? core.bytes(e.bytes) : '—');

				add(tr, [protoTd, srcTd, dstTd, stateTd, timeoutTd, bytesTd]);
				return tr;
			});
			tbody.replaceChildren.apply(tbody, rows);
		}

		if (state.view === 'graph') renderGraph(data);
		updateFooter(data);
	}

	async function fetchData() {
		if (!isOpen) return;
		if (loading) { pending = true; return; }
		loading = true;
		pending = false;
		var requestRevision = revision;
		refreshBtn.classList.add('is-spinning');
		clearTimeout(timer);
		try {
			var res = await api.connections({
				ip: state.ip,
				proto: state.proto === 'all' ? '' : state.proto,
				state: state.status === 'all' ? '' : state.status,
				q: state.q,
				limit: 200,
				graph: state.aggregate,
				scope: state.scope,
				target: state.target
			});
			if (isOpen && requestRevision === revision) {
				if (res && res.summary)
					renderData(res);
				else
					showLoadError('连接数据暂不可用');
			}
		} catch (e) {
			if (isOpen && requestRevision === revision)
				showLoadError('读取连接失败：' + (e && e.message || e));
		} finally {
			loading = false;
			refreshBtn.classList.remove('is-spinning');
			if (isOpen && pending) fetchData();
			else if (isOpen && !paused) timer = setTimeout(fetchData, 3000);
		}
	}

	function open(initialIp, meta) {
		state.ip = initialIp || '';
		state.proto = 'all';
		state.status = 'all';
		state.q = '';
		state.target = '';
		if (meta && meta.returnDeviceMac) {
			returnDevice = { mac: meta.returnDeviceMac, name: meta.returnDeviceName || meta.returnDeviceMac };
			setText(backDeviceBtn, '← 返回 ' + returnDevice.name);
			backDeviceBtn.style.display = '';
		} else {
			returnDevice = null;
			backDeviceBtn.style.display = 'none';
		}
		syncStandaloneHref();
		revision++;
		lastData = null;
		resetGraph = true;
		expanded = false;
		updateExpandBtn();
		graph.reset();
		targetFilter.hidden = true;
		clearTimeout(searchTimer);
		searchInput.value = '';
		paused = false;
		updatePauseBtn();
		updateFilterButtons();
		setInitialLoading(true);
		if (!isOpen) {
			previousFocus = document.activeElement;
			isOpen = true;
			if (helpers && helpers.lockScroll)
				helpers.lockScroll();
		}
		backdrop.style.display = 'flex';
		modalBody.scrollTop = 0;
		tableWrap.scrollTop = 0;
		requestAnimationFrame(function() {
			if (!isOpen) return;
			backdrop.classList.add('is-open');
			closeBtn.focus({ preventScroll: true });
		});
		fetchData();
	}

	function close() {
		if (!isOpen)
			return;
		isOpen = false;
		revision++;
		pending = false;
		clearTimeout(searchTimer);
		if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
		if (helpers && helpers.closeSelects)
			helpers.closeSelects();
		if (helpers && helpers.unlockScroll)
			helpers.unlockScroll();
		clearTimeout(timer);
		backdrop.classList.remove('is-open');
		setTimeout(function() {
			if (!isOpen)
				backdrop.style.display = 'none';
		}, 180);
	}

	return {
		open: open,
		close: close,
		isOpen: function() { return isOpen; }
	};
}

return baseclass.extend({ createConnectionsModal: createConnectionsModal });
