'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.icons as icons';
'require maofan.format as format';
'require maofan.connections_graph as connectionsGraph';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var CSS_REV = '1.4.8-r1';

function pickEnum(value, allowed, fallback) {
	return allowed.indexOf(value) >= 0 ? value : fallback;
}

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

	// Page header
	var totalPill = el('span', 'mf-pill-muted', '共 — 条');
	var tcpPill = el('span', 'mf-cg-stat-pill', 'TCP —');
	var udpPill = el('span', 'mf-cg-stat-pill', 'UDP —');
	var poolPill = el('span', 'mf-cg-stat-pill', '连接池 —');
	var statPills = add(el('div', 'mf-cg-page-stats'), [tcpPill, udpPill, poolPill]);

	var backLink = el('a', 'mf-btn mf-btn-sm mf-cg-back', '返回主页');
	backLink.href = (api && api.homeUrl) || '/cgi-bin/luci/admin/dashboard';

	var pauseBtn = el('button', 'mf-btn mf-btn-sm');
	pauseBtn.type = 'button';
	var refreshBtn = el('button', 'mf-btn mf-btn-sm');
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

	// Device chips
	var devChipsWrap = el('div', 'mf-cm-devices');
	var devSection = add(el('div', 'mf-cm-dev-section mf-cg-page-devs'), [
		el('div', 'mf-cm-sec-label', '按终端筛选'),
		devChipsWrap
	]);

	// Filter bar
	var protoBtns = {};
	var protoSeg = makeSegment('协议筛选', [['all', '全部'], ['tcp', 'TCP'], ['udp', 'UDP']], state.proto, function(v) {
		state.proto = v;
		changeFilter();
	}, protoBtns);

	var stateBtns = {};
	var stateSeg = makeSegment('连接状态筛选', [['all', '全部状态'], ['established', '已建立'], ['connecting', '连接中'], ['closing', '等待关闭']], state.status, function(v) {
		state.status = v;
		changeFilter();
	}, stateBtns);

	var searchInput = el('input', 'mf-cm-search-input');
	searchInput.type = 'search';
	searchInput.value = state.q;
	searchInput.placeholder = '搜索设备名、IP 或端口…';
	searchInput.setAttribute('aria-label', '搜索设备名、IP 或端口');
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

	var toolbar = add(el('div', 'mf-cm-toolbar mf-cg-page-toolbar'), [
		add(el('div', 'mf-cm-filters'), [protoSeg, stateSeg]),
		searchBox
	]);

	// Graph options bar
	function makeTool(label, items, key) {
		return add(el('div', 'mf-cg-tool'), [
			el('span', 'mf-cg-tool-label', label),
			makeSegment(label, items, state[key], function(value) {
				state[key] = value;
				if (key === 'metric') {
					if (lastData) renderGraph(lastData);
				} else {
					state.target = '';
					detailOpen = false;
					changeFilter();
				}
			})
		]);
	}

	var graphTools = add(el('div', 'mf-cg-tools mf-cg-page-tools'), [
		makeTool('聚合', [['ip', '目标 IP'], ['port', 'IP:端口'], ['subnet', '/24 网段']], 'aggregate'),
		makeTool('粗细', [['rate', '按速率'], ['count', '按连接数'], ['bytes', '按流量']], 'metric'),
		makeTool('范围', [['external', '仅外网'], ['all', '含内网']], 'scope')
	]);
	var reorder = el('button', 'mf-btn mf-btn-sm mf-cg-reorder', '重新排序');
	reorder.type = 'button';
	dom.setTooltip(reorder, '按当前粗细指标重新排序；自动刷新保留现有节点位置', 'top');
	reorder.onclick = function() {
		resetGraph = true;
		if (lastData) renderGraph(lastData);
	};
	graphTools.appendChild(add(el('div', 'mf-cg-tool-actions'), [reorder]));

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

	var controlsCard = add(el('section', 'mf-card mf-cg-page-controls'), [devSection, toolbar, graphTools, targetFilter]);

	// Full-height graph stage
	var graph = connectionsGraph.create(helpers, function(selection) {
		if (selection.list) {
			if (selection.ip != null) state.ip = selection.ip;
			if (selection.target != null) state.target = selection.target;
			detailOpen = true;
			changeFilter();
			if (detailCard && typeof detailCard.scrollIntoView === 'function')
				detailCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
		} else if (selection.ip != null) {
			state.ip = state.ip === selection.ip ? '' : selection.ip;
			state.target = '';
			detailOpen = false;
			changeFilter();
		}
	});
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
		for (var t = 0; t < 5; t++) {
			rightCol.appendChild(add(el('div', 'mf-cg-skel-node'), [
				el('span', 'mf-skel-bar mf-skel-sm'),
				el('span', 'mf-skel-bar mf-skel-xs')
			]));
		}
		for (var f = 0; f < 5; f++)
			flowCol.appendChild(el('span', 'mf-skel-bar mf-cg-skel-flow'));
		var wrap = add(el('div', 'mf-cg-skel-stage'), [leftCol, flowCol, rightCol]);
		wrap.setAttribute('aria-busy', 'true');
		wrap.setAttribute('aria-label', '正在读取连接关系图');
		return wrap;
	}

	var graphSkelEl = buildGraphSkeleton();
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
		revision++;
		resetGraph = true;
		syncBanner();
		fetchData();
	}

	function updateFooter(data) {
		var statusNote = paused ? '已暂停自动刷新' : '每 3 秒自动刷新';
		var countNote = data.graph ? ('聚合 ' + (data.matched || 0) + ' 条匹配连接') : ('共显示 ' + (data.entries || []).length + ' 条匹配连接');
		var rateNote = data.graph && data.graph.accounting === false ? ' · 连接流量计数不可用，速率不可用'
			: data.graph && data.graph.sampled === false ? ' · 等待下一次采样计算速率' : '';
		var scopeNote = data.graph ? (state.scope === 'all' ? '含内网' : '仅外网') : '兼容列表，未按范围过滤';
		setText(footerNote, statusNote + ' · ' + countNote + ' · ' + scopeNote + rateNote);
	}

	function renderEntries(entries) {
		if (!entries.length) {
			var emptyRow = el('tr', 'mf-cm-empty-row');
			var td = el('td', 'mf-note', '当前筛选条件下没有活跃连接');
			td.colSpan = 6;
			emptyRow.appendChild(td);
			tbody.replaceChildren(emptyRow);
			return;
		}
		var rows = entries.map(function(e) {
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
			var timeoutTd = el('td', 'is-right mf-cm-mono', e.timeout + 's');
			var bytesTd = el('td', 'is-right mf-cm-mono', e.bytes > 0 ? core.bytes(e.bytes) : '—');
			add(tr, [protoTd, srcTd, dstTd, stateTd, timeoutTd, bytesTd]);
			return tr;
		});
		tbody.replaceChildren.apply(tbody, rows);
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
			state.target = '';
			detailOpen = false;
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
				state.target = '';
				detailOpen = false;
				changeFilter();
			};
			chips.push(chip);
		});
		devChipsWrap.replaceChildren.apply(devChipsWrap, chips);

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
