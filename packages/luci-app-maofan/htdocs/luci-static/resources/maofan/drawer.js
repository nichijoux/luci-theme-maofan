'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.format as format';
'require maofan.drawer_charts as drawerCharts';
'require maofan.drawer_static_ip as staticIp';
'require maofan.icons as icons';

const { el, btn, add, setText, show, svgNode, copyText } = dom;
const ICON_CHOICES = [
	{ key: 'auto', label: '自动' }, { key: 'phone', label: '手机' }, { key: 'laptop', label: '笔记本' }, { key: 'desktop', label: '台式机' },
	{ key: 'tablet', label: '平板' }, { key: 'tv', label: '电视' }, { key: 'nas', label: 'NAS' }, { key: 'speaker', label: '音箱' },
	{ key: 'game', label: '游戏机' }, { key: 'iot', label: '智能家居' }, { key: 'router', label: '路由/AP' }, { key: 'appliance', label: '白电家电' },
	{ key: 'camera', label: '摄像头' }, { key: 'printer', label: '打印机' }, { key: 'docker', label: '容器/虚机' }, { key: 'devices', label: '其他设备' }
];
const NAME_SOURCE_LABELS = { ptr: '上游 DHCP / DNS (PTR)', mdns: '局域网 mDNS', nbns: '局域网 NetBIOS' };

function formatDuration(sec) {
	if (sec == null || !Number.isFinite(sec) || sec < 0) return '—';
	const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
	return d > 0 ? `${d} 天 ${h} 小时` : (h > 0 ? `${h} 小时 ${m} 分钟` : `${Math.max(1, m)} 分钟`);
}

function signalQuality(dbm) {
	if (dbm == null) return { bars: 0, text: '未知', cls: 'muted' };
	if (dbm >= -60) return { bars: 4, text: '极佳', cls: 'ok' };
	if (dbm >= -70) return { bars: 3, text: '良好', cls: 'ok' };
	return dbm >= -80 ? { bars: 2, text: '一般', cls: 'warn' } : { bars: 1, text: '较弱', cls: 'danger' };
}

function createSignalBarsSvg(bars, cls) {
	const svg = svgNode('svg', { viewBox: '0 0 20 16', 'aria-hidden': 'true', class: `mf-sig-bars tone-${cls}` });
	[4, 7, 10, 14].forEach((h, i) => svg.appendChild(svgNode('rect', { x: 1 + i * 5, y: 15 - h, width: 3.4, height: h, rx: 1, class: i < bars ? 'is-on' : 'is-off' })));
	return svg;
}

function createDeviceDrawer(hostRoot, api, helpers, callbacks) {
	let currentMac = null, currentData = null, editOpen = false, selectedIcon = 'auto';
	let saving = false, chartMode = 'realtime', lastDailySig = null, lastRealtimeSig = null;

	const sheet = dom.overlay(hostRoot, 'mf-drawer-backdrop', 'aside', 'mf-drawer', '终端详情', helpers, () => {
		currentMac = null;
		staticPanel.reset();
		toggleEdit(false);
		if (callbacks && callbacks.onChange) callbacks.onChange(null);
	}, 200);

	const bigIconBox = el('div', 'mf-dr-big-ico'), nameEl = el('div', 'mf-dr-name', '—');
	const editBtn = add(btn('mf-icon-btn mf-dr-edit-btn', null, () => toggleEdit(!editOpen), {
		title: '重命名与更换图标', 'aria-label': '重命名与更换图标'
	}), [helpers.icon('edit', 'mf-ico')]);
	const statusBadge = el('span', 'mf-badge-sm ok', '活跃在线');
	const accessBadge = el('span', 'mf-badge-sm info', ''), durationBadge = el('span', 'mf-pill-muted', '');

	const makeCopyChip = (label, field) => {
		const textEl = el('span', '', '—');
		const chip = add(btn('mf-copy-chip', null, () => {
			if (currentData && currentData.client[field]) copyText(currentData.client[field], chip);
		}), [el('span', 'mf-copy-k', label), textEl, helpers.icon('copy', 'mf-copy-ico'), el('span', 'mf-copy-done', '已复制')]);
		return { chip, textEl };
	};
	const ipChip = makeCopyChip('IPv4', 'ip'), macChip = makeCopyChip('MAC', 'mac');
	const identityBlock = add(el('div', 'mf-dr-identity'), [
		add(el('div', 'mf-dr-id-row'), [
			bigIconBox,
			add(el('div', 'mf-dr-id-main'), [
				add(el('div', 'mf-dr-name-row'), [nameEl, editBtn, statusBadge]),
				add(el('div', 'mf-dr-sub-row'), [accessBadge, durationBadge])
			])
		]),
		add(el('div', 'mf-dr-copy-row'), [ipChip.chip, macChip.chip])
	]);

	const editNameInput = el('input', 'mf-dr-input', null, { type: 'text', maxLength: 48, placeholder: '输入自定义名称（留空恢复默认）' });
	const iconPickerBtns = {};
	const iconGrid = add(el('div', 'mf-icon-picker'), ICON_CHOICES.map(choice => {
		const b = add(btn('mf-icon-opt', null, () => { selectedIcon = choice.key; updateIconPicker(); }), [
			helpers.icon(choice.key === 'auto' ? 'sparkles' : choice.key, 'mf-icon-opt-svg'),
			el('span', '', choice.label)
		]);
		iconPickerBtns[choice.key] = b;
		return b;
	}));
	const editErrorEl = el('div', 'mf-dr-edit-err', '', { style: { display: 'none' } });
	const saveEditBtn = btn('mf-btn mf-btn-sm mf-primary', '保存', saveDeviceCustomization);
	const editPanel = add(el('div', 'mf-dr-edit-panel', null, { style: { display: 'none' } }), [
		el('div', 'mf-dr-edit-label', '设备名称'), editNameInput,
		el('div', 'mf-dr-edit-label', '设备图标'), iconGrid, editErrorEl,
		add(el('div', 'mf-dr-edit-actions'), [btn('mf-btn mf-btn-sm', '取消', () => toggleEdit(false)), saveEditBtn])
	]);

	const drDownVal = el('strong', 'mf-down', '—'), drUpVal = el('strong', 'mf-up', '—');
	const drRateBar = add(el('div', 'mf-dr-rate-bar'), [
		add(el('div', 'mf-dr-rate-item'), [el('span', 'mf-note', '↓ 当前下载'), drDownVal]),
		add(el('div', 'mf-dr-rate-item'), [el('span', 'mf-note', '↑ 当前上传'), drUpVal])
	]);
	const drChartWrap = el('div', 'mf-dr-chart-wrap');
	const totCols = ['本月下载', '本月上传', '本月总计'].map(lbl => {
		const l = el('span', 'mf-note', lbl), v = el('strong', '', '—');
		return { el: add(el('div', 'mf-dr-tot-col'), [l, v]), l, v };
	});
	const switchMode = mode => () => { chartMode = mode; if (currentData) renderTrafficCard(currentData); };
	const tabRtBtn = btn('mf-seg-btn is-active', '实时趋势', switchMode('realtime'));
	const tab7dBtn = btn('mf-seg-btn', '近 7 天', switchMode('daily'));
	const trafficSection = add(el('div', 'mf-dr-section'), [
		add(el('div', 'mf-dr-sec-head'), [el('div', 'mf-dr-sec-title', '流量与统计'), add(el('div', 'mf-seg mf-seg-xs'), [tabRtBtn, tab7dBtn])]),
		add(el('div', 'mf-dr-traffic-card'), [drRateBar, drChartWrap, add(el('div', 'mf-dr-totals'), totCols.map(c => c.el))])
	]);

	const qualityTitle = el('div', 'mf-dr-sec-title', '连接质量'), qualityGrid = el('div', 'mf-dr-qgrid');
	const qualitySection = add(el('div', 'mf-dr-section'), [qualityTitle, qualityGrid]);

	const makeKv = (label, onClick) => {
		const val = el('strong', 'mf-dr-kv-val', '—');
		return { row: add(el('div', 'mf-dr-kv', null, { onclick: onClick }), [el('span', 'mf-note', label), val]), val };
	};
	const ipv6Kv = makeKv('IPv6 地址', () => currentData && currentData.client.ipv6 && copyText(currentData.client.ipv6, ipv6Kv.row));
	const allocKv = makeKv('分配方式'), origHostKv = makeKv('原始主机名'), nameSrcKv = makeKv('名称来源'), vendorKv = makeKv('设备厂商');
	const netSection = add(el('div', 'mf-dr-section'), [
		el('div', 'mf-dr-sec-title', '网络信息'),
		add(el('div', 'mf-dr-kv-list'), [ipv6Kv, allocKv, origHostKv, nameSrcKv, vendorKv].map(k => k.row))
	]);

	const staticPanel = staticIp.create(api, helpers, callbacks, () => currentData,
		() => toggleEdit(false), open => staticIpBtn.classList.toggle('is-active', open));

	const openConnsForCurrent = () => {
		if (!currentData) return;
		const target = currentData.client.mac || currentData.client.ip;
		sheet.close();
		if (callbacks && callbacks.onViewConnections) callbacks.onViewConnections(target);
	};
	const viewConnsText = el('span', '', '查看该设备连接');
	const viewConnsBtn = add(btn('mf-btn mf-primary mf-dr-foot-btn', null, openConnsForCurrent), [helpers.icon('link', 'mf-btn-ico'), viewConnsText]);
	const staticIpBtn = add(btn('mf-btn mf-dr-foot-btn', null, () => {
		if (api.staticIpGet && api.staticIpSave) staticPanel.toggle(!staticPanel.isOpen());
		else location.href = api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp';
	}), [helpers.icon('settings', 'mf-btn-ico'), el('span', '', '静态 IP 分配')]);

	add(sheet.panel, [
		add(el('div', 'mf-drawer-top'), [el('h3', '', '终端详情'), sheet.closeBtn]),
		add(el('div', 'mf-drawer-body'), [identityBlock, editPanel, trafficSection, qualitySection, netSection, staticPanel.el]),
		add(el('div', 'mf-drawer-foot'), [viewConnsBtn, staticIpBtn])
	]);

	function updateIconPicker() {
		Object.keys(iconPickerBtns).forEach(k => {
			const active = selectedIcon === k;
			iconPickerBtns[k].classList.toggle('is-active', active);
			iconPickerBtns[k].setAttribute('aria-pressed', active ? 'true' : 'false');
		});
	}

	function toggleEdit(visible) {
		editOpen = !!visible;
		if (editOpen && staticPanel.isOpen()) staticPanel.toggle(false);
		show(editPanel, editOpen);
		editBtn.classList.toggle('is-active', editOpen);
		show(editErrorEl, false);
		if (editOpen && currentData) {
			const c = currentData.client;
			editNameInput.value = c.custom_name || '';
			editNameInput.placeholder = `输入名称（留空恢复：${c.hostname || c.mac}）`;
			selectedIcon = c.icon || 'auto';
			updateIconPicker();
			setTimeout(() => editNameInput.focus(), 50);
		}
	}

	async function saveDeviceCustomization() {
		if (!currentData || saving) return;
		saving = true; saveEditBtn.disabled = true; saveEditBtn.textContent = '保存中…';
		show(editErrorEl, false);
		try {
			const res = await api.deviceSave(currentData.client.mac, editNameInput.value.trim(), selectedIcon);
			if (!res || !res.ok) throw Error((res && res.error) || '保存失败');
			toggleEdit(false);
			if (callbacks && callbacks.onSaved) callbacks.onSaved();
		} catch (e) {
			setText(editErrorEl, `保存失败：${e.message || e}`);
			show(editErrorEl, true);
		} finally {
			saving = false; saveEditBtn.disabled = false; saveEditBtn.textContent = '保存';
		}
	}

	editNameInput.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); saveDeviceCustomization(); } });

	const makeTile = (label, mainNodes, subText, fn) => add(
		el('div', `mf-dr-qtile${fn ? ' is-clickable' : ''}`, null, { onclick: fn }),
		[el('div', 'mf-dr-qlabel', label), add(el('div', 'mf-dr-qmain'), mainNodes), el('div', 'mf-dr-qsub', subText || '')]
	);

	function renderTrafficCard(item) {
		const isDaily = chartMode === 'daily';
		tabRtBtn.classList.toggle('is-active', !isDaily);
		tab7dBtn.classList.toggle('is-active', isDaily);
		setText(drDownVal, core.rate(item.rx));
		setText(drUpVal, core.rate(item.tx));
		show(drRateBar, !isDaily);

		let footer;
		if (isDaily) {
			lastRealtimeSig = null;
			const dates = item.dailyDates || [], series = item.dailySeries || [];
			const sig = `${(item.client && item.client.mac) || ''}|${JSON.stringify(dates)}|${JSON.stringify(series)}`;
			if (lastDailySig !== sig) { lastDailySig = sig; drChartWrap.replaceChildren(drawerCharts.createDailyBarChart(dates, series)); }
			const [sumRx, sumTx] = series.reduce(([r, t], p) => [r + (p[0] || 0), t + (p[1] || 0)], [0, 0]);
			footer = [['7 天下载', core.bytes(sumRx)], ['7 天上传', core.bytes(sumTx)], ['7 天总计', core.bytes(sumRx + sumTx)]];
		} else {
			lastDailySig = null;
			const sig = `${item.client.mac}|${JSON.stringify(item.history || [])}`;
			if (lastRealtimeSig !== sig) { lastRealtimeSig = sig; drChartWrap.replaceChildren(drawerCharts.createMiniAreaChart(item.history)); }
			const p = item.periodLabel || '本月', t = item.t;
			footer = [[`${p}下载`, t ? core.bytes(t.rx) : '—'], [`${p}上传`, t ? core.bytes(t.tx) : '—'], [`${p}总计`, t ? core.bytes(t.rx + t.tx) : '—']];
		}
		footer.forEach(([l, v], i) => { setText(totCols[i].l, l); setText(totCols[i].v, v); });
	}

	function render(item) {
		currentData = item;
		const c = item.client, w = c.wireless;
		icons.renderDeviceIcon(bigIconBox, c, item.ouiIcons, 'mf-dr-big-svg');
		setText(nameEl, c.name);

		const isOffline = c.online === false || c.state === 'OFFLINE';
		const isReachable = !isOffline && ['REACHABLE', 'DELAY', 'PROBE'].includes(c.state);
		statusBadge.className = `mf-badge-sm ${isReachable ? 'ok' : 'muted'}`;
		setText(statusBadge, isOffline ? '● 已离线' : (isReachable ? '● 活跃在线' : '● 休眠待机'));

		if (isOffline) {
			accessBadge.className = 'mf-badge-sm muted';
			setText(accessBadge, c.access && c.access !== '历史记录' ? c.access.replace(/^Wi-Fi\s*·\s*/i, 'Wi-Fi ') : '离线终端');
			show(durationBadge, true);
			setText(durationBadge, `最后在线：${format.formatLastSeen(c.last_seen, item.nowSec)}`);
		} else if (w) {
			accessBadge.className = 'mf-badge-sm info';
			setText(accessBadge, `${w.wifi_gen ? `${w.wifi_gen} · ` : 'Wi-Fi · '}${w.band}`);
			show(durationBadge, w.connected_time != null);
			if (w.connected_time != null) setText(durationBadge, `已连接 ${formatDuration(w.connected_time)}`);
		} else {
			accessBadge.className = 'mf-badge-sm muted';
			setText(accessBadge, '有线接入');
			show(durationBadge, false);
		}

		setText(ipChip.textEl, c.ip || '—');
		setText(macChip.textEl, c.mac || '—');
		renderTrafficCard(item);

		const connsCount = c.conns != null ? c.conns : 0;
		const dhcpSub = c.dhcp_expires != null ? `DHCP 剩余 ${formatDuration(c.dhcp_expires)}` : (c.dhcp_static ? '已配置静态绑定' : '无 DHCP 租约');
		const connsTile = makeTile('活跃连接', [el('strong', 'mf-dr-qval', `${connsCount} 条`), el('span', 'mf-dr-qlink', '查看明细 ›')], dhcpSub, openConnsForCurrent);

		let tiles;
		if (isOffline) {
			setText(qualityTitle, '离线状态');
			tiles = [
				makeTile('最后在线', [el('strong', 'mf-dr-qval', format.formatLastSeen(c.last_seen, item.nowSec))], `上次接入：${c.access || '历史记录'}`),
				makeTile('DHCP 状态', [el('strong', 'mf-dr-qval', c.dhcp_static ? '静态绑定' : (c.dhcp_expires != null ? '租约有效' : '无活跃租约'))], dhcpSub)
			];
		} else if (w) {
			setText(qualityTitle, '无线连接质量');
			const sq = signalQuality(w.signal);
			const specSub = [w.mhz && `${w.mhz} MHz`, w.nss && `${w.nss}×${w.nss} MIMO`].filter(Boolean).join(' · ') || w.band;
			tiles = [
				makeTile('信号强度', [createSignalBarsSvg(sq.bars, sq.cls), el('strong', 'mf-dr-qval', w.signal != null ? `${w.signal} dBm` : '—'), el('span', `mf-badge-sm ${sq.cls}`, sq.text)], w.noise != null ? `底噪 ${w.noise} dBm` : '无线信号强度'),
				makeTile('无线规格', [el('strong', 'mf-dr-qval', w.wifi_gen || `Wi-Fi ${w.band}`)], specSub),
				makeTile('物理协商速率', [el('strong', 'mf-dr-qval', w.rx_rate != null ? `↓ ${Math.round(w.rx_rate)} Mbps` : '—')], w.tx_rate != null ? `↑ ${Math.round(w.tx_rate)} Mbps · 物理协商` : '物理协商速率'),
				connsTile
			];
		} else {
			setText(qualityTitle, '连接状态');
			tiles = [makeTile('接入方式', [helpers.icon('wired', 'mf-ico'), el('strong', 'mf-dr-qval', '有线接入')], `接口 ${c.device || 'br-lan'}`), connsTile];
		}
		qualityGrid.replaceChildren(...tiles);

		const setKv = (kv, val, title) => { show(kv.row, !!val); setText(kv.val, val || '—'); if (val && title) kv.row.title = title; };
		setKv(ipv6Kv, c.ipv6, '点击复制 IPv6 地址');
		setText(allocKv.val, c.dhcp_static ? 'DHCP 静态绑定' : (c.dhcp_expires != null ? 'DHCP 动态分配' : '静态地址 / 未知'));
		setKv(origHostKv, c.custom_name && c.hostname && c.hostname !== c.custom_name ? c.hostname : '');
		setKv(nameSrcKv, c.name_source ? (NAME_SOURCE_LABELS[c.name_source] || c.name_source) : '');
		setKv(vendorKv, c.oui_vendor || '');
		setText(viewConnsText, `查看该设备连接 (${connsCount})`);
	}

	return {
		open(item) {
			currentMac = item.client.mac; lastRealtimeSig = lastDailySig = null;
			staticPanel.reset(); toggleEdit(false); render(item); sheet.open();
			if (callbacks && callbacks.onChange) callbacks.onChange(currentMac);
		},
		sync(list) {
			if (!sheet.isOpen() || !currentMac) return;
			const found = (list || []).find(d => d.client.mac === currentMac);
			if (found) render(found);
		},
		close: sheet.close,
		isOpen: sheet.isOpen,
		currentMac: () => currentMac
	};
}

return baseclass.extend({ createDeviceDrawer });
