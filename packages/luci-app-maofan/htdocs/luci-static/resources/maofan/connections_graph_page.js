'use strict';
'require baseclass';
'require maofan.connections_ui as connectionUi';
'require maofan.dom as dom';
'require maofan.icons as icons';
'require maofan.format as format';
'require maofan.connections_graph as connectionsGraph';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var CSS_REV = '1.5.0-r2';

function pickEnum(value, allowed, fallback) {
	return allowed.indexOf(value) >= 0 ? value : fallback;
}

function mount(root, api, initial) {
	initial = initial || {};
	var stopped = false;
	var first = true;
	var paused = false;
	var loading = false;
	var pending = false;
	var revision = 0;
	var lastData = null;
	var resetGraph = true;
	var detailOpen = !!initial.target;
	var detailOrigin = null;
	var timer = null;
	var searchTimer = null;
	var state = {
		ip: initial.ip ? String(initial.ip) : '',
		proto: pickEnum(initial.proto, ['all', 'tcp', 'udp'], 'all'),
		status: pickEnum(initial.state || initial.status, ['all', 'established', 'connecting', 'closing'], 'all'),
		q: initial.q ? String(initial.q) : '',
		aggregate: pickEnum(initial.graph || initial.aggregate, ['ip', 'port', 'subnet'], 'ip'),
		metric: pickEnum(initial.metric, ['rate', 'count', 'bytes'], 'rate'),
		scope: pickEnum(initial.scope, ['external', 'all'], 'external'),
		target: initial.target ? String(initial.target) : ''
	};

	var css = document.getElementById('maofan-dashboard-css');
	if (!css) {
		css = document.createElement('link');
		css.id = 'maofan-dashboard-css';
		document.head.appendChild(css);
	}
	css._maofanUsers = (css._maofanUsers || 0) + 1;
	css.rel = 'stylesheet';
	css.href = (typeof L !== 'undefined' ? L.resource() : '/resources') + '/maofan/dashboard.css?v=' + CSS_REV;
	root.classList.add('mf-dashboard', 'mf-cg-page');

	var helpers = {
		icon: icons.icon,
		guessIcon: format.guessDeviceIcon
	};

	// Page header
	var totalPill = el('span', 'mf-pill-muted', '共 — 条');
	var tcpPill = el('span', 'mf-cg-stat-pill', 'TCP —');
	var udpPill = el('span', 'mf-cg-stat-pill', 'UDP —');
	var poolPill = el('span', 'mf-cg-stat-pill', '连接池 —');
	var statPills = add(el('div', 'mf-cg-page-stats'), [tcpPill, udpPill, poolPill]);

	var backLink = el('a', 'mf-btn mf-btn-sm mf-cg-back', '返回主页');
	backLink.href = (api && api.homeUrl) || '/cgi-bin/luci/admin/dashboard';

	var pauseBtn = el('button', 'mf-btn mf-btn-sm mf-cm-pause');
	pauseBtn.type = 'button';
	var refreshBtn = el('button', 'mf-btn mf-btn-sm mf-cm-refresh');
	refreshBtn.setAttribute('aria-label', '刷新');
	refreshBtn.type = 'button';
	add(refreshBtn, [helpers.icon('refresh', 'mf-btn-ico'), el('span', '', '刷新')]);

	var head = add(el('div', 'mf-cg-page-head'), [
		add(el('div', 'mf-cg-page-title'), [
			helpers.icon('link', 'mf-card-ico'),
			el('h2', '', '实时连接关系图'),
			totalPill,
			statPills
		]),
		add(el('div', 'mf-cg-page-actions'), [backLink, pauseBtn, refreshBtn])
	]);

	var controls = connectionUi.createControls(root, state, helpers, {
		page: true,
		query: function() {
			revision++;
			clearTimeout(searchTimer);
			searchTimer = setTimeout(changeFilter, 220);
		},
		change: function(clearDetail) {
			if (clearDetail) detailOpen = false;
			changeFilter();
		},
		metric: function() {
			if (lastData) renderGraph(lastData);
		},
		reorder: function() {
			resetGraph = true;
			if (lastData) renderGraph(lastData);
		}
	});
	var devChipsWrap = controls.chips;
	var graphTools = controls.graphTools;

	// Active source/target filter banner
	var targetNote = el('span', 'mf-cm-target-note');
	var clearTarget = el('button', 'mf-btn mf-btn-sm', '清除筛选');
	clearTarget.type = 'button';
	clearTarget.onclick = function() {
		state.ip = '';
		state.target = '';
		detailOpen = false;
		changeFilter();
	};
	var targetFilter = add(el('div', 'mf-cm-target-filter mf-cg-page-filter-banner'), [targetNote, clearTarget]);
	targetFilter.hidden = !state.ip && !state.target;

	var controlsCard = add(el('section', 'mf-card mf-cg-page-controls'), [controls.devices, controls.toolbar, graphTools, targetFilter]);

	// Full-height graph stage
	var graph = connectionsGraph.create(helpers, function(selection) {
		if (selection.list) {
			detailOrigin = document.activeElement;
			if (selection.ip != null) state.ip = selection.ip;
			if (selection.target != null) state.target = selection.target;
			detailOpen = true;
			changeFilter();
			dom.scrollToSection(detailCard);
			detailClose.focus({ preventScroll: true });
		} else if (selection.ip != null) {
			state.ip = state.ip === selection.ip ? '' : selection.ip;
			state.target = '';
			detailOpen = false;
			changeFilter();
		}
	});
	var graphSkelEl = connectionUi.buildGraphSkeleton();
	var stageCard = add(el('section', 'mf-card mf-cg-page-stage'), [graphSkelEl, graph.root]);
	graph.root.hidden = true;

	function setInitialLoading(active) {
		root.classList.toggle('is-initial-loading', active);
		if (active)
			root.setAttribute('data-mf-skel-pending', '1');
		else
			root.removeAttribute('data-mf-skel-pending');
		graphSkelEl.hidden = !active;
		graph.root.hidden = active;
		if (active) {
			var skChips = [];
			for (var i = 0; i < 5; i++)
				skChips.push(el('span', 'mf-skel-bar mf-cm-chip-skel'));
			devChipsWrap.replaceChildren.apply(devChipsWrap, skChips);
		}
	}

	// Inline drilldown detail table card (opens on clicking target or edge)
	var detailTitle = el('span', 'mf-cg-detail-title', '连接明细');
	var detailClose = el('button', 'mf-btn mf-btn-sm', '关闭明细');
	detailClose.type = 'button';
	detailClose.onclick = function() {
		state.target = '';
		detailOpen = false;
		changeFilter();
		if (detailOrigin && detailOrigin.isConnected) detailOrigin.focus();
		else controls.search.focus();
		detailOrigin = null;
	};
	var detailHead = add(el('div', 'mf-cg-detail-head'), [detailTitle, detailClose]);
	var table = el('table', 'mf-table mf-cm-table');
	var theadRow = el('tr');
	['协议', '来源终端', '目标地址', '状态', '超时', '流量'].forEach(function(t, idx) {
		theadRow.appendChild(el('th', idx >= 4 ? 'is-right' : '', t));
	});
	table.appendChild(add(el('thead'), [theadRow]));
	var tbody = el('tbody');
	table.appendChild(tbody);
	var detailTableWrap = add(el('div', 'mf-cm-table-wrap mf-cg-detail-table'), [table]);
	var detailCard = add(el('section', 'mf-card mf-cg-page-detail'), [detailHead, detailTableWrap]);
	detailCard.hidden = !detailOpen;

	var footerNote = el('div', 'mf-cg-page-footer', '正在读取实时连接…');

	root.replaceChildren(head, controlsCard, stageCard, detailCard, footerNote);
	setInitialLoading(true);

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
		if (paused) clearTimeout(timer);
		else fetchData();
	};

	refreshBtn.onclick = function() {
		fetchData();
	};

	function renderGraph(data) {
		if (data.graph) graph.draw(data.graph, state.metric, resetGraph);
		else graph.unavailable();
		resetGraph = false;
	}

	function syncBanner() {
		targetFilter.hidden = !state.target && !state.ip;
		var source = lastData && lastData.graph && (lastData.graph.devices || []).find(function(n) { return n.key === state.ip; });
		if (!source && lastData && lastData.devices) {
			source = lastData.devices.find(function(d) {
				var k = d.is_router ? '__router__' : (d.mac || d.ip);
				return k === state.ip || d.ip === state.ip;
			});
		}
		var parts = [];
		if (state.ip) parts.push('终端：' + (source ? source.name || source.ip : state.ip));
		if (state.target) parts.push('目标：' + state.target);
		var label = parts.join(' · ');
		setText(targetNote, label);
		setText(detailTitle, label ? ('连接明细 · ' + label) : '连接明细');
		detailCard.hidden = !detailOpen;
	}

	function changeFilter() {
		clearTimeout(searchTimer);
		controls.sync();
		revision++;
		resetGraph = true;
		syncBanner();
		fetchData();
	}

	function updateFooter(data) {
		setText(footerNote, connectionUi.footer(state, data, paused));
	}

	function renderEntries(entries) {
		if (!entries.length) {
			var emptyRow = el('tr', 'mf-cm-empty-row');
			var td = el('td', 'mf-note', '无匹配连接');
			td.colSpan = 6;
			emptyRow.appendChild(td);
			tbody.replaceChildren(emptyRow);
			return;
		}
		connectionUi.renderRows(tbody, entries);
	}

	function showLoadError(message) {
		if (!lastData) {
			devChipsWrap.replaceChildren();
			graph.unavailable(message);
			setInitialLoading(false);
		}
		setText(footerNote, message);
	}

	function renderData(data) {
		if (!lastData)
			setInitialLoading(false);
		lastData = data;
		var globalSum = data.summary || {};
		var sum = data.filtered_summary || globalSum;
		var total = sum.total || 0;
		var poolTotal = globalSum.total || 0;
		var max = globalSum.max || 0;
		var pct = max > 0 ? Math.min(100, (poolTotal / max) * 100) : 0;

		setText(totalPill, '共 ' + total.toLocaleString() + ' 条');
		setText(tcpPill, 'TCP ' + (sum.tcp || 0).toLocaleString());
		setText(udpPill, 'UDP ' + (sum.udp || 0).toLocaleString());
		setText(poolPill, '连接池 ' + (pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)) + '%');

		controls.updateDevices(data, poolTotal);
		syncBanner();
		renderGraph(data);
		if (detailOpen) renderEntries(data.entries || []);
		updateFooter(data);
	}

	async function fetchData() {
		if (stopped) return;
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
			if (!stopped && requestRevision === revision) {
				if (res && res.summary)
					renderData(res);
				else
					showLoadError('连接数据暂不可用');
			}
		} catch (e) {
			if (!stopped && requestRevision === revision)
				showLoadError('读取连接失败：' + (e && e.message || e));
		} finally {
			loading = false;
			first = false;
			refreshBtn.classList.remove('is-spinning');
			if (!stopped && pending) fetchData();
			else if (!stopped && !paused) timer = setTimeout(fetchData, document.hidden ? 5000 : 3000);
		}
	}

	function onVisibilityChange() {
		if (!stopped && !document.hidden && !paused) fetchData();
	}
	document.addEventListener('visibilitychange', onVisibilityChange);

	var observer = new MutationObserver(function() {
		if (!root.isConnected && !first) cleanup();
	});
	observer.observe(document.body, { childList: true, subtree: true });

	function cleanup() {
		if (stopped) return;
		stopped = true;
		clearTimeout(timer);
		clearTimeout(searchTimer);
		observer.disconnect();
		document.removeEventListener('visibilitychange', onVisibilityChange);
		if (--css._maofanUsers === 0) css.remove();
	}

	fetchData();
	return cleanup;
}

return baseclass.extend({ mount: mount });
