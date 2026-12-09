'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.icons as icons';
'require maofan.charts as charts';
'require maofan.router_status as routerStatus';
'require maofan.offload_notice as offloadNotice';

var el = dom.el;
var add = dom.add;
var icon = icons.icon;

function button(text, fn, cls, iconName) {
	var b = el('button', cls || 'mf-btn');
	b.type = 'button';
	if (iconName)
		b.appendChild(icon(iconName, 'mf-btn-ico'));
	b.appendChild(el('span', '', text));
	b.onclick = fn;
	return b;
}

function cardHeader(iconName, title, iconCls, extra) {
	var left = add(el('div', 'mf-card-title-left'), [
		iconName ? icon(iconName, 'mf-card-ico ' + (iconCls || '')) : null,
		el('h3', '', title)
	]);
	var head = add(el('div', 'mf-card-head'), [left]);
	if (extra)
		head.appendChild(extra);
	return head;
}

function create(root, api, events) {
	root.replaceChildren();

	// Top bar: Model + optional Update Pill + Command Palette + Undoable Reboot
	var modelEl = el('strong', 'mf-model', 'OpenWrt');
	var topLeft = add(el('div', 'mf-top-left'), [modelEl]);
	var isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
	var cmdBtn = el('button', 'mf-btn mf-cmd-pill');
	cmdBtn.type = 'button';
	cmdBtn.setAttribute('aria-label', '打开快捷指令面板');
	add(cmdBtn, [
		icon('search', 'mf-btn-ico'),
		el('span', 'mf-cmd-pill-label', '快捷指令'),
		el('kbd', 'mf-kbd-chip', isMac ? '⌘K' : 'Ctrl+K')
	]);
	cmdBtn.onclick = function() {
		if (typeof window !== 'undefined' && window.mfCommandPalette && typeof window.mfCommandPalette.open === 'function')
			window.mfCommandPalette.open('');
	};
	if (typeof window === 'undefined' || !window.mfCommandPalette)
		cmdBtn.style.display = 'none';

	var rebootPending = null;
	var rebootLabelEl = el('span', '', '重启路由器');
	var rebootBtn = el('button', 'mf-btn mf-primary mf-reboot-btn');
	rebootBtn.type = 'button';
	add(rebootBtn, [icon('reboot', 'mf-btn-ico'), rebootLabelEl]);

	function cancelRebootCountdown(silent) {
		if (!rebootPending)
			return;
		var pending = rebootPending;
		rebootPending = null;
		clearInterval(pending.interval);
		clearTimeout(pending.timer);
		if (pending.toast && typeof pending.toast.dismiss === 'function')
			pending.toast.dismiss('cancel-btn');
		rebootBtn.classList.remove('is-armed');
		dom.setText(rebootLabelEl, '重启路由器');
		if (!silent)
			dom.toast({ message: '已取消重启路由器', tone: 'info', duration: 2400 });
	}

	async function executeReboot() {
		rebootBtn.disabled = true;
		dom.setText(rebootLabelEl, '正在重启…');
		try {
			if (api && typeof api.rebootNow === 'function')
				await api.rebootNow();
			else if (api && typeof api.reboot === 'function')
				await api.reboot();
		} catch (e) {
			events.onError('重启失败：' + (e.message || e));
		} finally {
			rebootBtn.disabled = false;
			rebootBtn.classList.remove('is-armed');
			dom.setText(rebootLabelEl, '重启路由器');
		}
	}

	function triggerRebootFlow() {
		if (rebootPending) {
			cancelRebootCountdown(false);
			return;
		}
		// If direct rebootNow is unavailable (legacy bridge), fall back directly
		if (!api || typeof api.rebootNow !== 'function') {
			executeReboot();
			return;
		}
		var left = 5;
		rebootBtn.classList.add('is-armed');
		dom.setText(rebootLabelEl, left + 's 后重启（点击取消）');
		var pending = { interval: null, timer: null, toast: null };
		rebootPending = pending;
		pending.interval = setInterval(function() {
			left--;
			if (left > 0 && rebootPending === pending)
				dom.setText(rebootLabelEl, left + 's 后重启（点击取消）');
		}, 1000);
		pending.toast = dom.toast({
			id: 'mf-reboot-countdown',
			tone: 'warn',
			countdownSec: 5,
			formatCountdown: function(sec) { return '路由器将在 ' + sec + ' 秒后重启'; },
			detail: '重启期间网络会短暂断开，按 Esc 或点击右侧按钮可随时撤销',
			actionLabel: '取消重启',
			onAction: function() { cancelRebootCountdown(false); },
			secondaryLabel: '立即重启',
			onSecondary: function() {
				cancelRebootCountdown(true);
				executeReboot();
			},
			onCancel: function() {
				if (rebootPending === pending)
					cancelRebootCountdown(false);
			},
			onComplete: function() {
				if (rebootPending === pending) {
					cancelRebootCountdown(true);
					executeReboot();
				}
			}
		});
	}

	rebootBtn.onclick = triggerRebootFlow;
	var topActions = add(el('div', 'mf-top-actions'), [cmdBtn, rebootBtn]);
	var top = add(el('div', 'mf-top'), [topLeft, topActions]);

	// Status banner (context-aware & intent-driven jump targets)
	var statusDot = el('span', 'mf-pulse-dot');
	var statusWanText = el('strong', '', '网络检测中');
	var statusDevText = el('span', '', '0 台已发现设备');
	var statusDevBtn = add(el('button', 'mf-status-item mf-status-jump'), [icon('devices', 'mf-status-ico'), statusDevText]);
	statusDevBtn.type = 'button';
	dom.setTooltip(statusDevBtn, '定位到客户端列表', 'top');
	var statusUptimeText = el('span', '', '已运行 —');
	var statusActionLink = el('a', 'mf-status-action', '检查接口配置 ›');
	statusActionLink.href = (api && api.urls && api.urls.network) || '/cgi-bin/luci/admin/network/network';
	statusActionLink.style.display = 'none';
	var statusEl = add(el('div', 'mf-status'), [
		add(el('span', 'mf-status-item'), [statusDot, statusWanText]),
		el('span', 'mf-status-sep', ''),
		statusDevBtn,
		el('span', 'mf-status-sep', ''),
		add(el('span', 'mf-status-item'), [icon('clock', 'mf-status-ico'), statusUptimeText]),
		statusActionLink
	]);

	var errorMsgEl = el('span', 'mf-error-msg', '');
	var errorRetryBtn = el('button', 'mf-btn mf-btn-xs mf-error-retry', '立即重试');
	errorRetryBtn.type = 'button';
	errorRetryBtn.onclick = function() {
		if (events && typeof events.onRetry === 'function')
			events.onRetry();
	};
	var errorEl = add(el('div', 'mf-notice warn mf-error-banner'), [
		icon('alert', 'mf-notice-svg'),
		errorMsgEl,
		errorRetryBtn
	]);
	errorEl.setAttribute('role', 'alert');
	errorEl.style.display = 'none';

	// 4 KPI metric cards
	function makeRateCard(title, iconName, colorCls, noteText) {
		var c = el('section', 'mf-card mf-kpi');
		var head = add(el('div', 'mf-kpi-head'), [
			icon(iconName, 'mf-kpi-ico ' + colorCls),
			el('span', 'mf-kpi-title', title)
		]);
		var numEl = el('span', 'mf-kpi-num ' + colorCls, '—');
		var unitEl = el('span', 'mf-kpi-unit', '');
		var valWrap = add(el('div', 'mf-kpi-val'), [numEl, unitEl]);
		var noteEl = el('div', 'mf-note', noteText);
		add(c, [head, valWrap, noteEl]);
		return { card: c, numEl: numEl, unitEl: unitEl, noteEl: noteEl };
	}

	var downCard = makeRateCard('下载速率', 'down', 'mf-down', 'WAN 实际接收速率');
	var upCard = makeRateCard('上传速率', 'up', 'mf-up', 'WAN 实际发送速率');

	// Connections KPI card (clickable to open live connections monitor)
	var connCard = el('section', 'mf-card mf-kpi mf-kpi-clickable');
	connCard.setAttribute('role', 'button');
	connCard.setAttribute('tabindex', '0');
	dom.setTooltip(connCard, '点击查看实时连接明细', 'top');
	var connGraphLink = el('a', 'mf-kpi-graph-link', '关系图 ↗');
	connGraphLink.href = (api && api.urls && api.urls.connectionsGraph) || '/cgi-bin/luci/admin/status/connections_graph';
	dom.setTooltip(connGraphLink, '在独立页面打开完整连接关系图', 'top');
	connGraphLink.onclick = function(ev) {
		ev.stopPropagation();
	};
	var connHead = add(el('div', 'mf-kpi-head'), [
		icon('link', 'mf-kpi-ico'),
		el('span', 'mf-kpi-title', '连接数'),
		add(el('span', 'mf-kpi-links'), [connGraphLink, el('span', 'mf-kpi-link', '明细 ›')])
	]);
	var connNumEl = el('span', 'mf-kpi-num', '—');
	var connMaxEl = el('span', 'mf-kpi-max', '');
	var connValWrap = add(el('div', 'mf-kpi-val'), [connNumEl, connMaxEl]);
	var connFill = el('div', 'mf-bar-fill mf-bar-down');
	var connPctEl = el('span', 'mf-bar-pct', '0%');
	var connBarWrap = add(el('div', 'mf-bar-row'), [
		add(el('div', 'mf-bar-track'), [connFill]),
		connPctEl
	]);
	add(connCard, [connHead, connValWrap, connBarWrap]);
	connCard.onclick = function() {
		events.openConnections();
	};
	connCard.onkeydown = function(ev) {
		if (ev.key === 'Enter' || ev.key === ' ') {
			ev.preventDefault();
			events.openConnections();
		}
	};

	// NAT KPI card with capsule badge + compact refresh button
	var natCard = el('section', 'mf-card mf-kpi');
	var natBtn = button('刷新', events.triggerNat, 'mf-btn mf-btn-xs', 'refresh');
	dom.setTooltip(natBtn, '重新检测 NAT 类型', 'top');
	var natTitleEl = el('span', 'mf-kpi-title', 'NAT 类型');
	var natHead = add(el('div', 'mf-kpi-head'), [
		icon('nat', 'mf-kpi-ico'),
		natTitleEl,
		natBtn
	]);
	var natBadge = el('span', 'mf-badge muted', '尚未检测');
	var natValWrap = add(el('div', 'mf-kpi-val mf-kpi-badge-wrap'), [natBadge]);
	var natNote = el('span', 'mf-note', 'stun6.gou.fan');
	var natExtLink = el('a', 'mf-kpi-ext-link', '测 NAT ↗');
	natExtLink.href = 'https://mao.fan/mynat';
	natExtLink.target = '_blank';
	natExtLink.rel = 'noreferrer';
	dom.setTooltip(natExtLink, '前往 mao.fan/mynat 在线检测 NAT 类型', 'top');
	var natFoot = add(el('div', 'mf-nat-foot'), [natNote, natExtLink]);
	add(natCard, [natHead, natValWrap, natFoot]);

	var metrics = add(el('div', 'mf-metrics'), [
		downCard.card,
		upCard.card,
		connCard,
		natCard
	]);

	// Full-width Hardware Ports Strip Card (Ethernet + USB)
	var portsCard = el('section', 'mf-card mf-ports-bar-card');
	var portsActivePill = el('span', 'mf-pill-muted', '');
	var portsHeadLeft = add(el('div', 'mf-card-title-left'), [
		icon('wired', 'mf-card-ico'),
		el('h3', '', '物理接口'),
		portsActivePill
	]);
	var portsLegend = add(el('span', 'mf-ports-legend'), [
		add(el('span', 'mf-legend-item'), [el('i', 'mf-dot is-up'), document.createTextNode('已连接')]),
		add(el('span', 'mf-legend-item'), [el('i', 'mf-dot is-down'), document.createTextNode('未连接')])
	]);
	var portsCardHead = add(el('div', 'mf-card-head mf-ports-card-head'), [portsHeadLeft, portsLegend]);
	var ethStripEl = el('div', 'mf-eth-strip');
	var portsDivider = el('div', 'mf-ports-divider');
	var usbStripEl = el('div', 'mf-usb-strip');
	var hwPortsRow = add(el('div', 'mf-hwports-row'), [ethStripEl, portsDivider, usbStripEl]);
	add(portsCard, [portsCardHead, hwPortsRow]);

	// Traffic chart card (5m / 15m real-time rate + Today 24h / 7-day whole-home totals)
	var trafficCard = el('section', 'mf-card mf-equal-card');
	var trafficSubEl = el('span', 'mf-title-sub', '');
	trafficSubEl.style.display = 'none';
	var trafficHeadLeft = add(el('div', 'mf-card-title-left'), [
		icon('chart', 'mf-card-ico mf-down'),
		el('h3', '', '实时流量'),
		trafficSubEl
	]);
	var trafficViewBtns = {};
	function makeTrafficBtn(key, label) {
		var b = el('button', 'mf-seg-btn' + (key === '15m' ? ' is-active' : ''), label);
		b.type = 'button';
		b.onclick = function() {
			events.setTrafficView(key);
		};
		trafficViewBtns[key] = b;
		return b;
	}
	var trafficTools = add(el('div', 'mf-traffic-tools'), [
		add(el('span', 'mf-legend-pair'), [
			add(el('span', 'mf-legend-chip'), [el('i', 'mf-line-mark down'), document.createTextNode('下载')]),
			add(el('span', 'mf-legend-chip'), [el('i', 'mf-line-mark up'), document.createTextNode('上传')])
		]),
		add(el('div', 'mf-seg'), [
			makeTrafficBtn('15m', '15 分钟'),
			makeTrafficBtn('today', '今日'),
			makeTrafficBtn('7d', '7 天')
		])
	]);
	var chartWrap = el('div', 'mf-chart-wrap');
	var chartCtrl = charts.createTrafficChart(chartWrap);
	add(trafficCard, [add(el('div', 'mf-card-head'), [trafficHeadLeft, trafficTools]), chartWrap]);

	// Internet info card (aligned strictly to match Traffic chart height)
	var internetCard = el('section', 'mf-card mf-equal-card mf-internet-card');
	var wanTabsEl = el('div', 'mf-seg mf-seg-xs mf-wan-tabs');
	wanTabsEl.style.display = 'none';
	var wanProtoDot = el('i', 'mf-proto-dot');
	var wanProtoText = el('span', '', '');
	var wanProtoPill = add(el('span', 'mf-inet-pill'), [wanProtoDot, wanProtoText]);
	var internetHeadExtra = add(el('div', 'mf-inet-head-extra'), [wanTabsEl, wanProtoPill]);

	function makeCopyableInfoRow(label, copyHint) {
		var labelEl = el('span', 'mf-row-label', label);
		var valBtn = el('button', 'mf-row-val mf-copy-val', '—');
		valBtn.type = 'button';
		valBtn.onclick = function() {
			var raw = valBtn.dataset.copyVal || '';
			if (!raw)
				return;
			dom.copyText(raw).then(function(ok) {
				if (!ok) return;
				var prev = valBtn.dataset.copyVal;
				valBtn.classList.add('is-copied');
				dom.setText(valBtn, '已复制 ✓');
				clearTimeout(valBtn._copyTimer);
				valBtn._copyTimer = setTimeout(function() {
					valBtn.classList.remove('is-copied');
					if (valBtn.dataset.copyVal === prev)
						dom.setText(valBtn, prev || '—');
				}, 1300);
			});
		};
		if (copyHint)
			dom.setTooltip(valBtn, copyHint, 'top');
		var valWrap = add(el('div', 'mf-row-val-wrap'), [valBtn]);
		var rowEl = add(el('div', 'mf-row'), [labelEl, valWrap]);
		return { row: rowEl, labelEl: labelEl, valEl: valBtn, valWrap: valWrap };
	}
	var wanIpRow = makeCopyableInfoRow('WAN IPv4', '点击复制 WAN IPv4');
	var pubIpRow = makeCopyableInfoRow('公网 IPv4', '点击复制公网 IPv4');
	var pubIpTag = el('span', 'mf-badge-sm muted mf-pub-tag', '');
	pubIpTag.style.display = 'none';
	pubIpRow.valWrap.insertBefore(pubIpTag, pubIpRow.valEl);
	var gwRow = makeCopyableInfoRow('默认网关', '点击复制默认网关');
	var gwLatPill = el('span', 'mf-badge-sm muted mf-gw-lat-pill', '—');
	var gwLatRow = add(el('div', 'mf-row'), [
		el('span', 'mf-row-label', '网关延迟'),
		gwLatPill
	]);
	var dnsValEl = el('div', 'mf-dns-list');
	var dnsRow = {
		row: add(el('div', 'mf-row'), [el('span', 'mf-row-label', 'DNS 服务器'), dnsValEl]),
		valEl: dnsValEl
	};
	var ipv6ValEl = el('div', 'mf-ipv6-val');
	var ipv6Row = {
		row: add(el('div', 'mf-row mf-row-ipv6'), [el('span', 'mf-row-label', 'IPv6'), ipv6ValEl]),
		valEl: ipv6ValEl
	};
	var internetRows = add(el('div', 'mf-internet-rows'), [
		wanIpRow.row,
		pubIpRow.row,
		gwRow.row,
		gwLatRow,
		dnsRow.row,
		ipv6Row.row
	]);

	add(internetCard, [
		cardHeader('globe', '上网信息', '', internetHeadExtra),
		internetRows
	]);

	// Clients card (Online / Offline tabs + Month / Today traffic period switch)
	var devicesCard = el('section', 'mf-card mf-devices-card');
	var tabOnlineBtn = el('button', 'mf-seg-btn is-active', '在线 0');
	tabOnlineBtn.type = 'button';
	tabOnlineBtn.onclick = function() {
		events.setClientTab('online');
	};
	var tabOfflineBtn = el('button', 'mf-seg-btn', '离线 0');
	tabOfflineBtn.type = 'button';
	tabOfflineBtn.onclick = function() {
		events.setClientTab('offline');
	};
	var periodBtnToday = el('button', 'mf-seg-btn is-active', '今日');
	periodBtnToday.type = 'button';
	periodBtnToday.onclick = function() {
		events.setTrafficPeriod('today');
	};
	var periodBtnMonth = el('button', 'mf-seg-btn', '本月');
	periodBtnMonth.type = 'button';
	periodBtnMonth.onclick = function() {
		events.setTrafficPeriod('period');
	};
	var devFilterToggle = el('button', 'mf-icon-btn mf-dev-filter-toggle');
	devFilterToggle.type = 'button';
	devFilterToggle.setAttribute('aria-label', '筛选客户端');
	devFilterToggle.setAttribute('aria-expanded', 'false');
	dom.setTooltip(devFilterToggle, '按名称、IP 或 MAC 筛选客户端 (/)', 'top');
	devFilterToggle.appendChild(icon('search', 'mf-ico'));

	var devHeadRight = add(el('div', 'mf-dev-head-right'), [
		devFilterToggle,
		add(el('div', 'mf-seg mf-seg-xs'), [periodBtnToday, periodBtnMonth])
	]);
	var devCardIco = icon('devices', 'mf-card-ico mf-clients-card-ico');
	devCardIco.setAttribute('data-mf-icon', 'devices');
	var devHeaderLeft = add(el('div', 'mf-card-title-left'), [
		devCardIco,
		el('h3', '', '客户端'),
		add(el('div', 'mf-seg mf-seg-xs mf-client-tabs'), [tabOnlineBtn, tabOfflineBtn])
	]);
	var devHead = add(el('div', 'mf-card-head'), [devHeaderLeft, devHeadRight]);

	// Progressive inline client filter bar
	var devFilterInput = el('input', 'mf-dev-filter-input');
	devFilterInput.type = 'search';
	devFilterInput.placeholder = '筛选设备名、IP、MAC 或接入方式…';
	devFilterInput.setAttribute('aria-label', '筛选客户端');
	devFilterInput.setAttribute('data-mf-slash-search', '1');
	var devBandChip = el('button', 'mf-dev-band-chip', '');
	devBandChip.type = 'button';
	devBandChip.style.display = 'none';
	var devFilterClearBtn = el('button', 'mf-btn mf-btn-xs mf-dev-filter-clear', '清空');
	devFilterClearBtn.type = 'button';
	devFilterClearBtn.style.display = 'none';
	var devFilterBar = add(el('div', 'mf-dev-filter-bar'), [
		add(el('div', 'mf-dev-filter-input-wrap'), [
			icon('search', 'mf-dev-filter-ico'),
			devFilterInput
		]),
		devBandChip,
		devFilterClearBtn
	]);
	devFilterBar.style.display = 'none';

	devFilterToggle.onclick = function() {
		if (events && typeof events.toggleClientFilter === 'function')
			events.toggleClientFilter();
	};
	devFilterInput.oninput = function() {
		if (events && typeof events.setClientQuery === 'function')
			events.setClientQuery(devFilterInput.value);
	};
	devFilterInput.addEventListener('keydown', function(ev) {
		if (ev.key === 'Escape') {
			ev.preventDefault();
			if (events && typeof events.clearClientFilter === 'function')
				events.clearClientFilter(true);
		}
	});
	devBandChip.onclick = function() {
		if (events && typeof events.setClientBand === 'function')
			events.setClientBand('');
	};
	devFilterClearBtn.onclick = function() {
		if (events && typeof events.clearClientFilter === 'function')
			events.clearClientFilter(false);
	};

	statusDevBtn.onclick = function() {
		if (devicesCard && typeof devicesCard.scrollIntoView === 'function')
			devicesCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
	};

	var tableWrap = el('div', 'mf-table-wrap');
	var table = el('table', 'mf-table');
	var headRow = el('tr');
	var colAccessTh = el('th', '', '接入方式');
	var colDownTh = el('th', '', '下载');
	var colUpTh = el('th', '', '上传');
	var colLastSeenTh = el('th', '', '最后在线');
	colLastSeenTh.style.display = 'none';
	var totalColTh = el('th', 'is-right', '今日流量');
	add(headRow, [el('th', '', '设备'), colAccessTh, colDownTh, colUpTh, colLastSeenTh, totalColTh]);
	table.appendChild(add(el('thead'), [headRow]));
	var tableBody = el('tbody');
	table.appendChild(tableBody);
	tableWrap.appendChild(table);

	var emptyClientsText = el('span', 'mf-empty-text', '暂无已发现设备');
	var emptyClientsResetBtn = el('button', 'mf-btn mf-btn-xs mf-empty-reset', '清空筛选');
	emptyClientsResetBtn.type = 'button';
	emptyClientsResetBtn.style.display = 'none';
	emptyClientsResetBtn.onclick = function() {
		if (events && typeof events.clearClientFilter === 'function')
			events.clearClientFilter(false);
	};
	var emptyClientsEl = add(el('div', 'mf-note mf-empty'), [
		icon('devices', 'mf-empty-ico'),
		emptyClientsText,
		emptyClientsResetBtn
	]);
	emptyClientsEl.style.display = 'none';
	var toggleMoreBtn = el('button', 'mf-more-btn', '');
	toggleMoreBtn.type = 'button';
	toggleMoreBtn.style.display = 'none';
	toggleMoreBtn.onclick = function() {
		events.toggleDevices();
	};
	var nlbwNoticeEl = add(el('div', 'mf-notice warn'), [
		icon('alert', 'mf-notice-svg'),
		el('span', '', '暂未检测到 nlbwmon 或内核 conntrack 流量计数，单设备流量暂不可用。')
	]);
	nlbwNoticeEl.style.display = 'none';
	var offloadWarning = offloadNotice.create();
	add(devicesCard, [devHead, devFilterBar, offloadWarning.el, tableWrap, emptyClientsEl, toggleMoreBtn, nlbwNoticeEl]);

	var hardware = routerStatus.create(cardHeader('router', '路由器状态', ''), api, events.onFeatures);

	// Wireless Summary Card (auto falls back to Quick Links on wired/x86 routers)
	var urls = api.urls || {};
	var wifiCard = el('section', 'mf-card mf-wifi-card');
	var wifiManageLink = el('a', 'mf-card-link', '管理 ›');
	wifiManageLink.href = urls.wireless || '/cgi-bin/luci/admin/network/wireless';
	var wifiCardHead = cardHeader('wifi', '无线网络', 'mf-down', wifiManageLink);
	var wifiListEl = el('div', 'mf-wifi-list');
	add(wifiCard, [wifiCardHead, wifiListEl]);

	var quickCard = el('section', 'mf-card mf-quick-card');
	var quickGrid = add(el('div', 'mf-quick-grid'), [
		add(el('a', 'mf-quick-item'), [icon('wired', 'mf-ico'), el('span', '', '网络接口')]),
		add(el('a', 'mf-quick-item'), [icon('alert', 'mf-ico'), el('span', '', '防火墙')]),
		add(el('a', 'mf-quick-item'), [icon('clock', 'mf-ico'), el('span', '', '系统日志')]),
		add(el('a', 'mf-quick-item'), [icon('disk', 'mf-ico'), el('span', '', '软件包')])
	]);
	quickGrid.children[0].href = urls.network || '/cgi-bin/luci/admin/network/network';
	quickGrid.children[1].href = urls.firewall || '/cgi-bin/luci/admin/network/firewall';
	quickGrid.children[2].href = urls.syslog || '/cgi-bin/luci/admin/status/syslog';
	quickGrid.children[3].href = urls.software || '/cgi-bin/luci/admin/system/package-manager';
	add(quickCard, [cardHeader('devices', '常用入口', ''), quickGrid]);
	quickCard.style.display = 'none';

	var rightBottomCol = add(el('div', 'mf-col-right-bottom'), [
		hardware.el,
		wifiCard,
		quickCard
	]);

	var rowMid = add(el('div', 'mf-row-mid'), [
		trafficCard,
		internetCard
	]);
	var rowBottom = add(el('div', 'mf-row-bottom is-aligned'), [
		devicesCard,
		rightBottomCol
	]);

	add(root, [top, statusEl, errorEl, metrics, rowMid, rowBottom, portsCard]);

	return {
		topLeft: topLeft,
		modelEl: modelEl,
		statusEl: statusEl,
		statusDot: statusDot,
		statusWanText: statusWanText,
		statusDevText: statusDevText,
		statusUptimeText: statusUptimeText,
		statusActionLink: statusActionLink,
		errorEl: errorEl,
		errorMsgEl: errorMsgEl,
		triggerReboot: triggerRebootFlow,
		cancelReboot: function() { cancelRebootCountdown(true); },
		downNum: downCard.numEl,
		downUnit: downCard.unitEl,
		downNote: downCard.noteEl,
		upNum: upCard.numEl,
		upUnit: upCard.unitEl,
		upNote: upCard.noteEl,
		connNum: connNumEl,
		connMax: connMaxEl,
		connFill: connFill,
		connPct: connPctEl,
		natBadge: natBadge,
		natNote: natNote,
		natBtn: natBtn,
		natCard: natCard,
		natTitleEl: natTitleEl,
		portsCard: portsCard,
		portsActivePill: portsActivePill,
		hwPortsRow: hwPortsRow,
		ethStripEl: ethStripEl,
		portsDivider: portsDivider,
		usbStripEl: usbStripEl,
		trafficSubEl: trafficSubEl,
		trafficViewBtns: trafficViewBtns,
		chart: chartCtrl,
		wanTabsEl: wanTabsEl,
		wanProtoPill: wanProtoPill,
		wanProtoDot: wanProtoDot,
		wanProtoText: wanProtoText,
		wanIpLabel: wanIpRow.labelEl,
		wanIpEl: wanIpRow.valEl,
		pubIpEl: pubIpRow.valEl,
		pubIpTag: pubIpTag,
		gwEl: gwRow.valEl,
		gwLatPill: gwLatPill,
		dnsEl: dnsRow.valEl,
		ipv6El: ipv6Row.valEl,
		tabOnlineBtn: tabOnlineBtn,
		tabOfflineBtn: tabOfflineBtn,
		periodBtnMonth: periodBtnMonth,
		periodBtnToday: periodBtnToday,
		colAccessTh: colAccessTh,
		colDownTh: colDownTh,
		colUpTh: colUpTh,
		colLastSeenTh: colLastSeenTh,
		totalColTh: totalColTh,
		devicesCard: devicesCard,
		devFilterToggle: devFilterToggle,
		devFilterBar: devFilterBar,
		devFilterInput: devFilterInput,
		devBandChip: devBandChip,
		devFilterClearBtn: devFilterClearBtn,
		tableWrap: tableWrap,
		tableBody: tableBody,
		emptyClientsEl: emptyClientsEl,
		emptyClientsText: emptyClientsText,
		emptyClientsResetBtn: emptyClientsResetBtn,
		toggleMoreBtn: toggleMoreBtn,
		nlbwNoticeEl: nlbwNoticeEl,
		offloadNotice: offloadWarning,
		rowBottom: rowBottom,
		hardware: hardware,
		wifiCard: wifiCard,
		wifiListEl: wifiListEl,
		quickCard: quickCard
	};
}

return baseclass.extend({ create: create });
