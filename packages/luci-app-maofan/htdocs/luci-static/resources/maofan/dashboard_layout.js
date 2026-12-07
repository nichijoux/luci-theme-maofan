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

	// Top bar: Model + optional Update Pill + Reboot
	var modelEl = el('strong', 'mf-model', 'OpenWrt');
	var topLeft = add(el('div', 'mf-top-left'), [modelEl]);
	var rebootBtn = button('重启路由器', async function() {
		try {
			await api.reboot();
		} catch (e) {
			events.onError('重启失败：' + (e.message || e));
		}
	}, 'mf-btn mf-primary mf-reboot-btn', 'reboot');
	var top = add(el('div', 'mf-top'), [topLeft, rebootBtn]);

	// Status banner
	var statusDot = el('span', 'mf-pulse-dot');
	var statusWanText = el('strong', '', '网络检测中');
	var statusDevText = el('span', '', '0 台已发现设备');
	var statusUptimeText = el('span', '', '已运行 —');
	var statusEl = add(el('div', 'mf-status'), [
		add(el('span', 'mf-status-item'), [statusDot, statusWanText]),
		el('span', 'mf-status-sep', ''),
		add(el('span', 'mf-status-item'), [icon('devices', 'mf-status-ico'), statusDevText]),
		el('span', 'mf-status-sep', ''),
		add(el('span', 'mf-status-item'), [icon('clock', 'mf-status-ico'), statusUptimeText])
	]);

	var errorEl = el('div', 'mf-notice warn', '');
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
	var connHead = add(el('div', 'mf-kpi-head'), [
		icon('link', 'mf-kpi-ico'),
		el('span', 'mf-kpi-title', '连接数'),
		el('span', 'mf-kpi-link', '查看明细 ›')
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

	function makeInfoRow(label) {
		var labelEl = el('span', 'mf-row-label', label);
		var valEl = el('strong', 'mf-row-val', '—');
		var rowEl = add(el('div', 'mf-row'), [labelEl, valEl]);
		return { row: rowEl, labelEl: labelEl, valEl: valEl };
	}
	var wanIpRow = makeInfoRow('WAN IPv4');
	var pubIpRow = makeInfoRow('公网 IPv4');
	var gwRow = makeInfoRow('默认网关');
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
	var devHeadRight = add(el('div', 'mf-dev-head-right'), [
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

	var emptyClientsEl = el('p', 'mf-note mf-empty', '暂无已发现设备');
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
	add(devicesCard, [devHead, offloadWarning.el, tableWrap, emptyClientsEl, toggleMoreBtn, nlbwNoticeEl]);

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
		errorEl: errorEl,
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
		tableWrap: tableWrap,
		tableBody: tableBody,
		emptyClientsEl: emptyClientsEl,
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
