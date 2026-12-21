'use strict';
'require baseclass';
'require maofan.connections_ui as connectionUi';
'require maofan.dom as dom';
'require maofan.connections_graph as connectionsGraph';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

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
	modal.setAttribute('aria-label', '实时连接');

	// Header
	var totalPill = el('span', 'mf-pill-muted', '共 — 条');
	var pauseBtn = el('button', 'mf-btn mf-btn-sm mf-cm-pause');
	pauseBtn.type = 'button';
	var refreshBtn = el('button', 'mf-btn mf-btn-sm mf-cm-refresh');
	refreshBtn.setAttribute('aria-label', '刷新');
	refreshBtn.type = 'button';
	add(refreshBtn, [helpers.icon('refresh', 'mf-btn-ico'), el('span', '', '刷新')]);
	var closeBtn = el('button', 'mf-icon-btn');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));

	var standaloneLink = el('a', 'mf-btn mf-btn-sm mf-cg-standalone', '全屏 ↗');
	dom.setTooltip(standaloneLink, '打开独立关系图页', 'top');
	function syncStandaloneHref() {
		var baseUrl = (api && api.urls && api.urls.connectionsGraph) || '/cgi-bin/luci/admin/status/connections_graph';
		var params = [];
		if (state.ip) params.push('ip=' + encodeURIComponent(state.ip));
		if (state.proto && state.proto !== 'all') params.push('proto=' + encodeURIComponent(state.proto));
		if (state.status && state.status !== 'all') params.push('state=' + encodeURIComponent(state.status));
		if (state.q) params.push('q=' + encodeURIComponent(state.q));
		if (state.aggregate && state.aggregate !== 'ip') params.push('graph=' + encodeURIComponent(state.aggregate));
		if (state.metric !== 'rate') params.push('metric=' + encodeURIComponent(state.metric));
		if (state.target) params.push('target=' + encodeURIComponent(state.target));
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
	var viewSwitch = connectionUi.makeSegment('视图', [['graph', '关系图'], ['list', '连接列表']], state.view, function(value) {
		state.view = value;
		updateView();
	}, viewButtons);
	var header = add(el('div', 'mf-modal-head'), [
		add(el('div', 'mf-modal-title-wrap'), [
			backDeviceBtn,
			helpers.icon('link', 'mf-card-ico'),
			el('h3', '', '实时连接'),
			totalPill
		]),
		add(el('div', 'mf-modal-actions'), [viewSwitch, standaloneLink, pauseBtn, refreshBtn]), closeBtn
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

	// Filtering is shared with the standalone graph.
	var controls = connectionUi.createControls(modal, state, helpers, {
		page: false,
		query: function() {
			revision++;
			clearTimeout(searchTimer);
			searchTimer = setTimeout(changeFilter, 220);
		},
		change: changeFilter,
		metric: function() {
			syncStandaloneHref();
			if (lastData) renderGraph(lastData);
		},
		reorder: function() {
			resetGraph = true;
			if (lastData) renderGraph(lastData);
		}
	});
	var devChipsWrap = controls.chips;
	var graphTools = controls.graphTools;
	var searchInput = controls.search;

	var targetNote = el('span', 'mf-cm-target-note');
	var clearTarget = el('button', 'mf-btn mf-btn-sm', '清除筛选');
	clearTarget.type = 'button';
	clearTarget.onclick = function() {
		state.ip = '';
		state.target = '';
		changeFilter();
		searchInput.focus({ preventScroll: true });
	};
	var targetFilter = add(el('div', 'mf-cm-target-filter'), [targetNote, clearTarget]);
	var graph = connectionsGraph.create(helpers, function(selection) {
		if (selection.ip != null) state.ip = !selection.list && selection.ip === state.ip ? '' : selection.ip;
		if (!selection.list) state.target = '';
		if (selection.target != null) state.target = selection.target;
		if (selection.list) {
			state.view = 'list';
			controls.expand(false);
			modalBody.scrollTop = 0;
			tableWrap.scrollTop = 0;
		}
		updateView();
		changeFilter();
		if (selection.list) clearTarget.focus({ preventScroll: true });
	});
	var expanded = false;
	var expandBtn = el('button', 'mf-btn mf-btn-sm mf-cg-expand', '放大画布');
	expandBtn.type = 'button';
	expandBtn.setAttribute('aria-pressed', 'false');
	dom.setTooltip(expandBtn, '切换画布大小', 'top');
	expandBtn.onclick = function() {
		expanded = !expanded;
		updateExpandBtn();
	};
	controls.actions.appendChild(expandBtn);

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

	var graphSkelEl = connectionUi.buildGraphSkeleton();

	var modalBody = add(el('div', 'mf-cm-body'), [summaryRow, controls.devices, controls.toolbar, targetFilter, graphTools, graphSkelEl, graph.root, tableWrap]);
	add(modal, [header, modalBody, footerNote]);
	backdrop.appendChild(modal);
	hostRoot.appendChild(backdrop);
	updateView();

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
		clearTimeout(searchTimer);
		controls.sync();
		revision++;
		resetGraph = true;
		syncStandaloneHref();
		targetFilter.hidden = !state.target && !state.ip;
		var source = lastData && lastData.graph && (lastData.graph.devices || []).find(function(n) { return n.key === state.ip; });
		setText(targetNote, [state.ip ? '终端：' + (source ? source.name || source.ip : state.ip) : '', state.target ? '目标：' + state.target : ''].filter(Boolean).join(' · '));
		fetchData();
	}

	function updateFooter(data) {
		setText(footerNote, connectionUi.footer(state, data, paused));
	}

	modal.onkeydown = function(event) {
		if (event.isComposing || event.defaultPrevented) return;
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
			expanded = false;
			updateExpandBtn();
			searchInput.focus();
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
		pauseBtn.setAttribute('aria-label', paused ? '继续刷新' : '暂停刷新');
		pauseBtn.classList.toggle('is-paused', paused);
	}
	updatePauseBtn();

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

		controls.updateDevices(data, poolTotal);

		// Render connection rows
		var entries = data.entries || [];
		if (!entries.length) {
			var emptyRow = el('tr', 'mf-cm-empty-row');
			var hasFilters = !!(state.ip || state.proto !== 'all' || state.status !== 'all' || state.q || state.target);
			var td = el('td', 'mf-note');
			td.colSpan = 6;
			var emptyChildren = [el('span', '', hasFilters ? '无匹配连接' : '暂无活跃网络连接')];
			if (hasFilters) {
				var resetAllBtn = el('button', 'mf-btn mf-btn-xs mf-cm-empty-reset', '重置筛选');
				resetAllBtn.type = 'button';
				resetAllBtn.onclick = controls.reset;
				emptyChildren.push(resetAllBtn);
			}
			td.appendChild(add(el('div', 'mf-cm-empty-box'), emptyChildren));
			emptyRow.appendChild(td);
			tbody.replaceChildren(emptyRow);
		} else {
			connectionUi.renderRows(tbody, entries);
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
		modal.classList.toggle('has-return-device', !!(meta && meta.returnDeviceMac));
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
		targetFilter.hidden = !state.ip;
		setText(targetNote, state.ip ? '设备 ' + (meta && meta.returnDeviceName || state.ip) : '');
		clearTimeout(searchTimer);
		searchInput.value = '';
		paused = false;
		updatePauseBtn();
		controls.expand(false);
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
