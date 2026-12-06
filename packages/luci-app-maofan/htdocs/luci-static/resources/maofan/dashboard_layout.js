'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.icons as icons';
'require maofan.charts as charts';
'require maofan.router_status as routerStatus';

const { el, btn, add } = dom;
const { icon } = icons;

const div = (cls, kids, props) => add(el('div', cls, null, props), kids);
const sec = (cls, kids, props) => add(el('section', `mf-card ${cls}`, null, props), kids);
const span = (cls, kids) => add(el('span', cls), kids);
const iconBtn = (text, fn, cls, ico, props) => add(btn(cls || 'mf-btn', null, fn, props), [ico ? icon(ico, 'mf-btn-ico') : null, el('span', '', text)]);
const cardHeader = (ico, title, icoCls, extra) => div('mf-card-head', [
	div('mf-card-title-left', [ico ? icon(ico, `mf-card-ico ${icoCls || ''}`) : null, el('h3', '', title)]),
	extra || null
]);
const QUICK_LINKS = [
	['network', '/cgi-bin/luci/admin/network/network', 'wired', '网络接口'],
	['firewall', '/cgi-bin/luci/admin/network/firewall', 'alert', '防火墙'],
	['syslog', '/cgi-bin/luci/admin/status/syslog', 'clock', '系统日志'],
	['software', '/cgi-bin/luci/admin/system/package-manager', 'disk', '软件包']
];

function create(root, api, events) {
	root.replaceChildren();
	const modelEl = el('strong', 'mf-model', 'OpenWrt');
	const topLeft = div('mf-top-left', [modelEl]);
	const top = div('mf-top', [topLeft, iconBtn('重启路由器', async () => {
		try { await api.reboot(); } catch (e) { events.onError(`重启失败：${e.message || e}`); }
	}, 'mf-btn mf-primary mf-reboot-btn', 'reboot')]);

	const statusDot = el('span', 'mf-pulse-dot'), statusWanText = el('strong', '', '网络检测中');
	const statusDevText = el('span', '', '0 台已发现设备'), statusUptimeText = el('span', '', '已运行 —');
	const statusEl = div('mf-status', [
		span('mf-status-item', [statusDot, statusWanText]), el('span', 'mf-status-sep', ''),
		span('mf-status-item', [icon('devices', 'mf-status-ico'), statusDevText]), el('span', 'mf-status-sep', ''),
		span('mf-status-item', [icon('clock', 'mf-status-ico'), statusUptimeText])
	]);
	const errorEl = el('div', 'mf-notice warn', '', { style: { display: 'none' } });

	const makeRateCard = (title, ico, colorCls, note) => {
		const numEl = el('span', `mf-kpi-num ${colorCls}`, '—'), unitEl = el('span', 'mf-kpi-unit', ''), noteEl = el('div', 'mf-note', note);
		const card = sec('mf-kpi', [
			div('mf-kpi-head', [icon(ico, `mf-kpi-ico ${colorCls}`), el('span', 'mf-kpi-title', title)]),
			div('mf-kpi-val', [numEl, unitEl]), noteEl
		]);
		return { card, numEl, unitEl, noteEl };
	};
	const down = makeRateCard('下载速率', 'down', 'mf-down', 'WAN 实际接收速率');
	const up = makeRateCard('上传速率', 'up', 'mf-up', 'WAN 实际发送速率');

	const connNum = el('span', 'mf-kpi-num', '—'), connMax = el('span', 'mf-kpi-max', '');
	const connFill = el('div', 'mf-bar-fill mf-bar-down'), connPct = el('span', 'mf-bar-pct', '0%');
	const connCard = sec('mf-kpi mf-kpi-clickable', [
		div('mf-kpi-head', [icon('link', 'mf-kpi-ico'), el('span', 'mf-kpi-title', '连接数'), el('span', 'mf-kpi-link', '查看明细 ›')]),
		div('mf-kpi-val', [connNum, connMax]),
		div('mf-bar-row', [div('mf-bar-track', [connFill]), connPct])
	], {
		role: 'button', tabindex: '0', title: '点击查看实时连接明细',
		onclick: () => events.openConnections(),
		onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); events.openConnections(); } }
	});

	const natBtn = iconBtn('刷新', events.triggerNat, 'mf-btn mf-btn-xs', 'refresh', { title: '重新检测 NAT 类型' });
	const natTitleEl = el('span', 'mf-kpi-title', 'NAT 类型'), natBadge = el('span', 'mf-badge muted', '尚未检测'), natNote = el('span', 'mf-note', 'stun6.gou.fan');
	const natCard = sec('mf-kpi', [
		div('mf-kpi-head', [icon('nat', 'mf-kpi-ico'), natTitleEl, natBtn]),
		div('mf-kpi-val mf-kpi-badge-wrap', [natBadge]),
		div('mf-nat-foot', [natNote, el('a', 'mf-kpi-ext-link', '测 NAT ↗', { href: 'https://mao.fan/mynat', target: '_blank', rel: 'noreferrer', title: '前往 mao.fan/mynat 在线检测 NAT 类型' })])
	]);

	const portsActivePill = el('span', 'mf-pill-muted', '');
	const ethStripEl = el('div', 'mf-eth-strip'), portsDivider = el('div', 'mf-ports-divider'), usbStripEl = el('div', 'mf-usb-strip');
	const hwPortsRow = div('mf-hwports-row', [ethStripEl, portsDivider, usbStripEl]);
	const portsCard = sec('mf-ports-bar-card', [
		div('mf-card-head mf-ports-card-head', [
			div('mf-card-title-left', [icon('wired', 'mf-card-ico'), el('h3', '', '物理接口'), portsActivePill]),
			span('mf-ports-legend', [
				span('mf-legend-item', [el('i', 'mf-dot is-up'), document.createTextNode('已连接')]),
				span('mf-legend-item', [el('i', 'mf-dot is-down'), document.createTextNode('未连接')])
			])
		]),
		hwPortsRow
	]);

	const trafficSubEl = el('span', 'mf-title-sub', '', { style: { display: 'none' } });
	const trafficViewBtns = {};
	const segs = [['15m', '15 分钟'], ['today', '今日'], ['7d', '7 天']].map(([k, lbl]) =>
		(trafficViewBtns[k] = btn(`mf-seg-btn${k === '15m' ? ' is-active' : ''}`, lbl, () => events.setTrafficView(k)))
	);
	const chartWrap = el('div', 'mf-chart-wrap'), chart = charts.createTrafficChart(chartWrap);
	const trafficCard = sec('mf-equal-card', [
		div('mf-card-head', [
			div('mf-card-title-left', [icon('chart', 'mf-card-ico mf-down'), el('h3', '', '实时流量'), trafficSubEl]),
			div('mf-traffic-tools', [
				span('mf-legend-pair', [
					span('mf-legend-chip', [el('i', 'mf-line-mark down'), document.createTextNode('下载')]),
					span('mf-legend-chip', [el('i', 'mf-line-mark up'), document.createTextNode('上传')])
				]),
				div('mf-seg', segs)
			])
		]),
		chartWrap
	]);

	const wanTabsEl = el('div', 'mf-seg mf-seg-xs mf-wan-tabs', null, { style: { display: 'none' } });
	const wanProtoDot = el('i', 'mf-proto-dot'), wanProtoText = el('span', '', '');
	const wanProtoPill = span('mf-inet-pill', [wanProtoDot, wanProtoText]);
	const infoRow = (lbl, valNode, rowCls) => {
		const labelEl = el('span', 'mf-row-label', lbl), valEl = valNode || el('strong', 'mf-row-val', '—');
		return { row: div(`mf-row${rowCls ? ' ' + rowCls : ''}`, [labelEl, valEl]), labelEl, valEl };
	};
	const wanIpRow = infoRow('WAN IPv4'), pubIpRow = infoRow('公网 IPv4'), gwRow = infoRow('默认网关');
	const gwLatPill = el('span', 'mf-badge-sm muted mf-gw-lat-pill', '—'), dnsEl = el('div', 'mf-dns-list'), ipv6El = el('div', 'mf-ipv6-val');
	const internetCard = sec('mf-equal-card mf-internet-card', [
		cardHeader('globe', '上网信息', '', div('mf-inet-head-extra', [wanTabsEl, wanProtoPill])),
		div('mf-internet-rows', [
			wanIpRow.row, pubIpRow.row, gwRow.row,
			infoRow('网关延迟', gwLatPill).row, infoRow('DNS 服务器', dnsEl).row, infoRow('IPv6', ipv6El, 'mf-row-ipv6').row
		])
	]);

	const tabOnlineBtn = btn('mf-seg-btn is-active', '在线 0', () => events.setClientTab('online'));
	const tabOfflineBtn = btn('mf-seg-btn', '离线 0', () => events.setClientTab('offline'));
	const periodBtnToday = btn('mf-seg-btn is-active', '今日', () => events.setTrafficPeriod('today'));
	const periodBtnMonth = btn('mf-seg-btn', '本月', () => events.setTrafficPeriod('period'));
	const colAccessTh = el('th', '', '接入方式'), colDownTh = el('th', '', '下载'), colUpTh = el('th', '', '上传');
	const colLastSeenTh = el('th', '', '最后在线', { style: { display: 'none' } }), totalColTh = el('th', 'is-right', '今日流量');
	const tableBody = el('tbody');
	const emptyClientsEl = el('p', 'mf-note mf-empty', '暂无已发现设备', { style: { display: 'none' } });
	const toggleMoreBtn = btn('mf-more-btn', '', () => events.toggleDevices(), { style: { display: 'none' } });
	const nlbwNoticeEl = div('mf-notice warn', [
		icon('alert', 'mf-notice-svg'), el('span', '', '暂未检测到 nlbwmon 或内核 conntrack 流量计数，单设备流量暂不可用。')
	], { style: { display: 'none' } });
	const devicesCard = sec('mf-devices-card', [
		div('mf-card-head', [
			div('mf-card-title-left', [icon('devices', 'mf-card-ico'), el('h3', '', '客户端'), div('mf-seg mf-seg-xs mf-client-tabs', [tabOnlineBtn, tabOfflineBtn])]),
			div('mf-dev-head-right', [div('mf-seg mf-seg-xs', [periodBtnToday, periodBtnMonth])])
		]),
		div('mf-table-wrap', [add(el('table', 'mf-table'), [
			add(el('thead'), [add(el('tr'), [el('th', '', '设备'), colAccessTh, colDownTh, colUpTh, colLastSeenTh, totalColTh])]),
			tableBody
		])]),
		emptyClientsEl, toggleMoreBtn, nlbwNoticeEl
	]);

	const hardware = routerStatus.create(cardHeader('router', '路由器状态', ''), api, events.onFeatures);
	const urls = api.urls || {}, wifiListEl = el('div', 'mf-wifi-list');
	const wifiCard = sec('mf-wifi-card', [
		cardHeader('wifi', '无线网络', 'mf-down', el('a', 'mf-card-link', '管理 ›', { href: urls.wireless || '/cgi-bin/luci/admin/network/wireless' })),
		wifiListEl
	]);
	const quickCard = sec('mf-quick-card', [
		cardHeader('devices', '常用入口', ''),
		div('mf-quick-grid', QUICK_LINKS.map(([key, fb, ico, lbl]) =>
			add(el('a', 'mf-quick-item', null, { href: urls[key] || fb }), [icon(ico, 'mf-ico'), el('span', '', lbl)])
		))
	], { style: { display: 'none' } });

	const rowBottom = div('mf-row-bottom is-aligned', [devicesCard, div('mf-col-right-bottom', [hardware.el, wifiCard, quickCard])]);
	add(root, [top, statusEl, errorEl, div('mf-metrics', [down.card, up.card, connCard, natCard]), div('mf-row-mid', [trafficCard, internetCard]), rowBottom, portsCard]);

	return {
		topLeft, modelEl, statusEl, statusDot, statusWanText, statusDevText, statusUptimeText, errorEl,
		downNum: down.numEl, downUnit: down.unitEl, downNote: down.noteEl,
		upNum: up.numEl, upUnit: up.unitEl, upNote: up.noteEl,
		connNum, connMax, connFill, connPct, natBadge, natNote, natBtn, natCard, natTitleEl,
		portsCard, portsActivePill, hwPortsRow, ethStripEl, portsDivider, usbStripEl,
		trafficSubEl, trafficViewBtns, chart,
		wanTabsEl, wanProtoPill, wanProtoDot, wanProtoText,
		wanIpLabel: wanIpRow.labelEl, wanIpEl: wanIpRow.valEl, pubIpEl: pubIpRow.valEl, gwEl: gwRow.valEl,
		gwLatPill, dnsEl, ipv6El,
		tabOnlineBtn, tabOfflineBtn, periodBtnMonth, periodBtnToday,
		colAccessTh, colDownTh, colUpTh, colLastSeenTh, totalColTh,
		tableBody, emptyClientsEl, toggleMoreBtn, nlbwNoticeEl, rowBottom,
		hardware, wifiCard, wifiListEl, quickCard
	};
}

return baseclass.extend({ create });
