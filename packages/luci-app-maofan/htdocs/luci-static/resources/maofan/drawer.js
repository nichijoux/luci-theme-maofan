'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.format as format';
'require maofan.icons as icons';
'require maofan.drawer_charts as drawerCharts';
'require maofan.drawer_static_ip as staticIp';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var svgNode = dom.svgNode;
var copyText = dom.copyText;
var formatLastSeenText = format.formatLastSeen;
var createMiniAreaChart = drawerCharts.createMiniAreaChart;
var createDailyBarChart = drawerCharts.createDailyBarChart;

var ICON_CHOICES = [
	{ key: 'auto', label: '自动' },
	{ key: 'phone', label: '手机' },
	{ key: 'laptop', label: '笔记本' },
	{ key: 'desktop', label: '台式机' },
	{ key: 'tablet', label: '平板' },
	{ key: 'tv', label: '电视' },
	{ key: 'nas', label: 'NAS' },
	{ key: 'speaker', label: '音箱' },
	{ key: 'game', label: '游戏机' },
	{ key: 'iot', label: '智能家居' },
	{ key: 'router', label: '路由器' },
	{ key: 'appliance', label: '空调/家电' },
	{ key: 'camera', label: '摄像头' },
	{ key: 'printer', label: '打印机' },
	{ key: 'docker', label: '虚拟机/容器' },
	{ key: 'devices', label: '其他设备' }
];

function formatDuration(sec) {
	if (sec == null || !Number.isFinite(sec) || sec < 0)
		return '—';
	var d = Math.floor(sec / 86400);
	var h = Math.floor((sec % 86400) / 3600);
	var m = Math.floor((sec % 3600) / 60);
	if (d > 0)
		return d + ' 天 ' + h + ' 小时';
	if (h > 0)
		return h + ' 小时 ' + m + ' 分钟';
	return Math.max(1, m) + ' 分钟';
}

function signalQuality(dbm) {
	if (dbm == null)
		return { bars: 0, text: '未知', cls: 'muted' };
	if (dbm >= -60)
		return { bars: 4, text: '极佳', cls: 'ok' };
	if (dbm >= -70)
		return { bars: 3, text: '良好', cls: 'ok' };
	if (dbm >= -80)
		return { bars: 2, text: '一般', cls: 'warn' };
	return { bars: 1, text: '较弱', cls: 'danger' };
}

function createSignalBarsSvg(bars, cls) {
	var svg = svgNode('svg', { viewBox: '0 0 20 16', 'aria-hidden': 'true', class: 'mf-sig-bars tone-' + cls });
	var heights = [4, 7, 10, 14];
	heights.forEach(function(h, idx) {
		svg.appendChild(svgNode('rect', {
			x: 1 + idx * 5,
			y: 15 - h,
			width: 3.4,
			height: h,
			rx: 1,
			class: idx < bars ? 'is-on' : 'is-off'
		}));
	});
	return svg;
}

function createDeviceDrawer(hostRoot, api, helpers, callbacks) {
	var isOpen = false;
	var currentMac = null;
	var currentData = null;
	var editOpen = false, editVersion = 0;
	var selectedIcon = 'auto';
	var saving = false;
	var chartMode = 'realtime'; // 'realtime' | 'daily'
	var lastDailySig = null;
	var lastRealtimeSig = null;
	var previousFocus = null;

	var backdrop = el('div', 'mf-overlay-backdrop mf-drawer-backdrop');
	backdrop.style.display = 'none';
	var drawer = el('aside', 'mf-drawer');
	drawer.setAttribute('role', 'dialog');
	drawer.setAttribute('aria-modal', 'true');
	drawer.setAttribute('aria-label', '终端详情');

	// Top bar
	var closeBtn = el('button', 'mf-icon-btn');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', '关闭');
	closeBtn.appendChild(helpers.icon('close', 'mf-ico'));
	var topBar = add(el('div', 'mf-drawer-top'), [
		el('h3', '', '终端详情'),
		closeBtn
	]);

	// Scrollable body
	var body = el('div', 'mf-drawer-body');

	// Identity block
	var bigIconBox = el('div', 'mf-dr-big-ico');
	var nameEl = el('div', 'mf-dr-name', '—');
	var editBtn = el('button', 'mf-icon-btn mf-dr-edit-btn');
	editBtn.type = 'button';
	dom.setTooltip(editBtn, '重命名与更换图标', 'top');
	editBtn.setAttribute('aria-label', '重命名与更换图标');
	editBtn.appendChild(helpers.icon('edit', 'mf-ico'));
	var statusBadge = el('span', 'mf-badge-sm ok', '活跃在线');

	var accessBadge = el('span', 'mf-badge-sm info', '');
	var durationBadge = el('span', 'mf-pill-muted', '');

	var ipChipText = el('span', '', '—');
	var ipChip = add(el('button', 'mf-copy-chip'), [
		el('span', 'mf-copy-k', 'IPv4'),
		ipChipText,
		helpers.icon('copy', 'mf-copy-ico'),
		el('span', 'mf-copy-done', '已复制')
	]);
	ipChip.type = 'button';
	ipChip.onclick = function() {
		if (currentData && currentData.client.ip)
			copyText(currentData.client.ip, ipChip);
	};

	var macChipText = el('span', '', '—');
	var macChip = add(el('button', 'mf-copy-chip'), [
		el('span', 'mf-copy-k', 'MAC'),
		macChipText,
		helpers.icon('copy', 'mf-copy-ico'),
		el('span', 'mf-copy-done', '已复制')
	]);
	macChip.type = 'button';
	macChip.onclick = function() {
		if (currentData && currentData.client.mac)
			copyText(currentData.client.mac, macChip);
	};

	var identityBlock = add(el('div', 'mf-dr-identity'), [
		add(el('div', 'mf-dr-id-row'), [
			bigIconBox,
			add(el('div', 'mf-dr-id-main'), [
				add(el('div', 'mf-dr-name-row'), [nameEl, editBtn, statusBadge]),
				add(el('div', 'mf-dr-sub-row'), [accessBadge, durationBadge])
			])
		]),
		add(el('div', 'mf-dr-copy-row'), [ipChip, macChip])
	]);

	// Inline Edit Name & Icon Panel
	var editNameInput = el('input', 'mf-dr-input');
	editNameInput.type = 'text';
	editNameInput.maxLength = 48;
	editNameInput.placeholder = '输入自定义名称（留空恢复默认）';

	var iconGrid = el('div', 'mf-icon-picker');
	var iconPickerBtns = {};
	ICON_CHOICES.forEach(function(choice) {
		var b = el('button', 'mf-icon-opt');
		b.type = 'button';
		b.setAttribute('data-mf-icon', choice.key);
		var icKey = choice.key === 'auto' ? 'sparkles' : choice.key;
		add(b, [
			helpers.icon(icKey, 'mf-icon-opt-svg'),
			el('span', '', choice.label)
		]);
		b.onclick = function() {
			selectedIcon = choice.key;
			updateIconPickerSelection();
		};
		iconPickerBtns[choice.key] = b;
		iconGrid.appendChild(b);
	});

	var editErrorEl = el('div', 'mf-dr-edit-err', '');
	editErrorEl.style.display = 'none';

	var cancelEditBtn = el('button', 'mf-btn mf-btn-sm', '取消');
	cancelEditBtn.type = 'button';
	cancelEditBtn.onclick = function() {
		toggleEdit(false);
	};

	var saveEditBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '保存');
	saveEditBtn.type = 'button';
	saveEditBtn.onclick = saveDeviceCustomization;

	var editPanel = add(el('div', 'mf-dr-edit-panel'), [
		el('div', 'mf-dr-edit-label', '设备名称'),
		editNameInput,
		el('div', 'mf-dr-edit-label', '设备图标'),
		iconGrid,
		editErrorEl,
		add(el('div', 'mf-dr-edit-actions'), [cancelEditBtn, saveEditBtn])
	]);
	editPanel.style.display = 'none';

	editBtn.onclick = function() {
		toggleEdit(!editOpen);
	};

	// Section 1: Real-time traffic & 7-day history toggle
	var drDownVal = el('strong', 'mf-down', '—');
	var drUpVal = el('strong', 'mf-up', '—');
	var drRateBar = add(el('div', 'mf-dr-rate-bar'), [
		add(el('div', 'mf-dr-rate-item'), [el('span', 'mf-note', '↓ 当前下载'), drDownVal]),
		add(el('div', 'mf-dr-rate-item'), [el('span', 'mf-note', '↑ 当前上传'), drUpVal])
	]);
	var drChartWrap = el('div', 'mf-dr-chart-wrap');
	var drTotLabel1 = el('span', 'mf-note', '本月下载');
	var drTotLabel2 = el('span', 'mf-note', '本月上传');
	var drTotLabel3 = el('span', 'mf-note', '本月总计');
	var drTotDown = el('strong', '', '—');
	var drTotUp = el('strong', '', '—');
	var drTotAll = el('strong', '', '—');

	var tabRtBtn = el('button', 'mf-seg-btn is-active', '实时趋势');
	tabRtBtn.type = 'button';
	tabRtBtn.onclick = function() {
		chartMode = 'realtime';
		if (currentData) renderTrafficCard(currentData);
	};
	var tab7dBtn = el('button', 'mf-seg-btn', '近 7 天');
	tab7dBtn.type = 'button';
	tab7dBtn.onclick = function() {
		chartMode = 'daily';
		if (currentData) renderTrafficCard(currentData);
	};
	var trafficHead = add(el('div', 'mf-dr-sec-head'), [
		el('div', 'mf-dr-sec-title', '流量与统计'),
		add(el('div', 'mf-seg mf-seg-xs'), [tabRtBtn, tab7dBtn])
	]);

	var trafficSection = add(el('div', 'mf-dr-section'), [
		trafficHead,
		add(el('div', 'mf-dr-traffic-card'), [
			drRateBar,
			drChartWrap,
			add(el('div', 'mf-dr-totals'), [
				add(el('div', 'mf-dr-tot-col'), [drTotLabel1, drTotDown]),
				add(el('div', 'mf-dr-tot-col'), [drTotLabel2, drTotUp]),
				add(el('div', 'mf-dr-tot-col'), [drTotLabel3, drTotAll])
			])
		])
	]);

	// Section 2: Wireless / Connection Quality Grid (2x2 for Wi-Fi, 2x1 for Wired)
	var qualityTitle = el('div', 'mf-dr-sec-title', '连接质量');
	var qualityGrid = el('div', 'mf-dr-qgrid');
	var qualitySection = add(el('div', 'mf-dr-section'), [qualityTitle, qualityGrid]);

	// Section 3: Network info
	var ipv6Val = el('strong', 'mf-dr-kv-val', '—');
	var ipv6Row = add(el('div', 'mf-dr-kv'), [el('span', 'mf-note', 'IPv6 地址'), ipv6Val]);
	ipv6Row.onclick = function() {
		if (currentData && currentData.client.ipv6)
			copyText(currentData.client.ipv6, ipv6Row);
	};

	var allocVal = el('strong', 'mf-dr-kv-val', '—');
	var allocRow = add(el('div', 'mf-dr-kv'), [el('span', 'mf-note', '分配方式'), allocVal]);

	var origHostVal = el('strong', 'mf-dr-kv-val', '—');
	var origHostRow = add(el('div', 'mf-dr-kv'), [el('span', 'mf-note', '原始主机名'), origHostVal]);

	var netSection = add(el('div', 'mf-dr-section'), [
		el('div', 'mf-dr-sec-title', '网络信息'),
		add(el('div', 'mf-dr-kv-list'), [ipv6Row, allocRow, origHostRow])
	]);

	var staticPanel = staticIp.create(api, helpers, callbacks, function() { return currentData; },
		function() { toggleEdit(false); },
		function(open) { staticIpBtn.classList.toggle('is-active', open); });

	add(body, [identityBlock, editPanel, trafficSection, qualitySection, netSection, staticPanel.el]);

	// Sticky Footer
	var viewConnsText = el('span', '', '查看该设备连接');
	var viewConnsBtn = add(el('button', 'mf-btn mf-primary mf-dr-foot-btn'), [
		helpers.icon('link', 'mf-btn-ico'),
		viewConnsText
	]);
	viewConnsBtn.type = 'button';
	viewConnsBtn.onclick = function() {
		if (!currentData)
			return;
		var c = currentData.client;
		var target = c.mac || c.ip;
		var meta = { returnDeviceMac: c.mac, returnDeviceName: c.name || c.ip || c.mac };
		close();
		if (callbacks && callbacks.onViewConnections)
			callbacks.onViewConnections(target, meta);
	};

	var staticIpBtn = add(el('button', 'mf-btn mf-dr-foot-btn'), [
		helpers.icon('settings', 'mf-btn-ico'),
		el('span', '', '静态 IP 分配')
	]);
	staticIpBtn.type = 'button';
	staticIpBtn.onclick = function() {
		if (api.staticIpGet && api.staticIpSave) {
			staticPanel.toggle(!staticPanel.isOpen());
		} else {
			location.href = api.dhcpUrl || '/cgi-bin/luci/admin/network/dhcp';
		}
	};

	var footer = add(el('div', 'mf-drawer-foot'), [viewConnsBtn, staticIpBtn]);

	add(drawer, [topBar, body, footer]);
	backdrop.appendChild(drawer);
	hostRoot.appendChild(backdrop);

	closeBtn.onclick = close;
	dom.dismissOnBackdrop(backdrop, drawer, close);

	drawer.onkeydown = function(ev) {
		var tag = ev.target && ev.target.tagName;
		var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
		if (ev.key === 'Tab') {
			var focusable = Array.from(drawer.querySelectorAll('button,a[href],input,select,[tabindex="0"]')).filter(function(n) {
				return !n.disabled && n.style.display !== 'none' && (!n.getClientRects || n.getClientRects().length);
			});
			if (focusable.length) {
				var firstEl = focusable[0];
				var lastEl = focusable[focusable.length - 1];
				if (ev.shiftKey && document.activeElement === firstEl) {
					ev.preventDefault();
					lastEl.focus();
				} else if (!ev.shiftKey && document.activeElement === lastEl) {
					ev.preventDefault();
					firstEl.focus();
				}
			}
			return;
		}
		if (typing || ev.ctrlKey || ev.metaKey || ev.altKey)
			return;
		var k = String(ev.key || '').toLowerCase();
		if (k === 'e') {
			ev.preventDefault();
			toggleEdit(!editOpen);
		} else if (k === 's') {
			ev.preventDefault();
			staticIpBtn.click();
		} else if (k === 'c') {
			ev.preventDefault();
			viewConnsBtn.click();
		}
	};

	function handleEscape() {
		if (editOpen) {
			toggleEdit(false);
			editBtn.focus();
			return;
		}
		if (staticPanel.isOpen()) {
			staticPanel.toggle(false);
			staticIpBtn.focus();
			return;
		}
		close();
	}

	function updateIconPickerSelection() {
		Object.keys(iconPickerBtns).forEach(function(k) {
			iconPickerBtns[k].classList.toggle('is-active', selectedIcon === k);
			iconPickerBtns[k].setAttribute('aria-pressed', selectedIcon === k ? 'true' : 'false');
		});
	}

	function toggleEdit(show) {
		var version = ++editVersion;
		editOpen = !!show;
		if (editOpen && staticPanel.isOpen())
			staticPanel.toggle(false);
		editPanel.style.display = editOpen ? '' : 'none';
		editBtn.classList.toggle('is-active', editOpen);
		editErrorEl.style.display = 'none';
		if (editOpen && currentData) {
			var c = currentData.client;
			editNameInput.value = c.custom_name || '';
			editNameInput.placeholder = '输入名称（留空恢复：' + (c.hostname || c.mac) + '）';
			selectedIcon = c.icon || 'auto';
			updateIconPickerSelection();
			setTimeout(function() { if (version === editVersion && editOpen) editNameInput.focus(); }, 50);
		}
	}

	function applyLocalDevicePatch(item, nextCustomName, nextIcon, fallbackName) {
		if (!item || !item.client)
			return;
		var c = item.client;
		c.custom_name = nextCustomName;
		c.name = nextCustomName || fallbackName || c.hostname || c.ip || c.mac;
		c.icon = nextIcon === 'auto' ? '' : nextIcon;
		if (callbacks && typeof callbacks.onOptimisticUpdate === 'function')
			callbacks.onOptimisticUpdate(c.mac, { custom_name: nextCustomName, name: c.name, icon: nextIcon });
		else if (currentData && currentData.client.mac === c.mac)
			render(currentData);
	}

	async function persistDeviceChoice(item, nextCustomName, nextIcon, prevCustomName, prevIcon, prevDisplayName, allowUndo) {
		var mac = item.client.mac;
		applyLocalDevicePatch(item, nextCustomName, nextIcon, prevCustomName ? null : prevDisplayName);
		try {
			var res = await api.deviceSave(mac, nextCustomName, nextIcon);
			if (!res || !res.ok) throw Error((res && res.error) || '保存失败');
		} catch (error) {
			applyLocalDevicePatch(item, prevCustomName, prevIcon, prevDisplayName);
			throw error;
		}
		if (callbacks && callbacks.onSaved)
			callbacks.onSaved();
		if (allowUndo && (nextCustomName !== prevCustomName || nextIcon !== prevIcon)) {
			var label = nextCustomName || item.client.name || item.client.hostname || mac;
			dom.toast({
				message: '已更新设备「' + label + '」',
				tone: 'ok',
				actionLabel: '撤销',
				onAction: function() {
					persistDeviceChoice(item, prevCustomName, prevIcon, nextCustomName, nextIcon, prevDisplayName, false).then(function() {
						dom.toast({ message: '已撤销设备名称与图标修改', tone: 'info', duration: 2400 });
					}).catch(function(err) {
						dom.toast({ message: '撤销失败：' + (err.message || err), tone: 'danger' });
					});
				}
			});
		}
	}

	async function saveDeviceCustomization() {
		if (!currentData || saving)
			return;
		var item = currentData;
		var version = editVersion;
		var prevCustomName = item.client.custom_name || '';
		var prevDisplayName = item.client.name || item.client.hostname || item.client.ip || item.client.mac;
		var prevIcon = item.client.icon || 'auto';
		var nextCustomName = editNameInput.value.trim();
		var nextIcon = selectedIcon;
		saving = true;
		saveEditBtn.disabled = true;
		saveEditBtn.textContent = '保存中…';
		editErrorEl.style.display = 'none';
		try {
			await persistDeviceChoice(item, nextCustomName, nextIcon, prevCustomName, prevIcon, prevDisplayName, true);
			if (version === editVersion) toggleEdit(false);
		} catch (e) {
			if (version !== editVersion) return;
			setText(editErrorEl, '保存失败：' + (e.message || e));
			editErrorEl.style.display = '';
		} finally {
			saving = false;
			saveEditBtn.disabled = false;
			saveEditBtn.textContent = '保存';
		}
	}

	editNameInput.addEventListener('keydown', function(ev) {
		if (ev.key === 'Enter') {
			ev.preventDefault();
			saveDeviceCustomization();
		}
	});

	function makeQualityTile(label, mainNodes, subText, clickableFn) {
		var tile = el(clickableFn ? 'button' : 'div', 'mf-dr-qtile' + (clickableFn ? ' is-clickable' : ''));
		var mainWrap = add(el('div', 'mf-dr-qmain'), mainNodes);
		add(tile, [
			el('div', 'mf-dr-qlabel', label),
			mainWrap,
			el('div', 'mf-dr-qsub', subText || '')
		]);
		if (clickableFn) {
			tile.type = 'button';
			tile.onclick = clickableFn;
		}
		return tile;
	}

	function renderTrafficCard(item) {
		dom.setPressed(tabRtBtn, chartMode === 'realtime');
		dom.setPressed(tab7dBtn, chartMode === 'daily');

		setText(drDownVal, core.rate(item.rx));
		setText(drUpVal, core.rate(item.tx));

		if (chartMode === 'daily') {
			lastRealtimeSig = null;
			drRateBar.style.display = 'none';
			var dates = item.dailyDates || [];
			var series = item.dailySeries || [];
			var sig = (item.client && item.client.mac ? item.client.mac : '') + '|' + JSON.stringify(dates) + '|' + JSON.stringify(series);
			if (lastDailySig !== sig) {
				lastDailySig = sig;
				drChartWrap.replaceChildren(createDailyBarChart(dates, series));
			}
			var sumRx = 0, sumTx = 0;
			series.forEach(function(p) {
				sumRx += (p[0] || 0);
				sumTx += (p[1] || 0);
			});
			setText(drTotLabel1, '7 天下载');
			setText(drTotLabel2, '7 天上传');
			setText(drTotLabel3, '7 天总计');
			setText(drTotDown, core.bytes(sumRx));
			setText(drTotUp, core.bytes(sumTx));
			setText(drTotAll, core.bytes(sumRx + sumTx));
		} else {
			lastDailySig = null;
			drRateBar.style.display = '';
			var realtimeSig = item.client.mac + '|' + JSON.stringify(item.history || []);
			if (lastRealtimeSig !== realtimeSig) {
				drChartWrap.replaceChildren(createMiniAreaChart(item.history));
				lastRealtimeSig = realtimeSig;
			}
			var pLabel = item.periodLabel || '本月';
			setText(drTotLabel1, pLabel + '下载');
			setText(drTotLabel2, pLabel + '上传');
			setText(drTotLabel3, pLabel + '总计');
			setText(drTotDown, item.t ? core.bytes(item.t.rx) : '—');
			setText(drTotUp, item.t ? core.bytes(item.t.tx) : '—');
			setText(drTotAll, item.t ? core.bytes(item.t.rx + item.t.tx) : '—');
		}
	}

	function render(item) {
		currentData = item;
		var c = item.client;
		icons.renderDeviceIcon(bigIconBox, c, item.ouiIcons, 'mf-dr-big-svg');

		setText(nameEl, c.name);
		var isOffline = c.online === false || c.state === 'OFFLINE';
		var isReachable = !isOffline && (c.state === 'REACHABLE' || c.state === 'DELAY' || c.state === 'PROBE');
		statusBadge.className = 'mf-badge-sm ' + (isOffline ? 'muted' : (isReachable ? 'ok' : 'muted'));
		setText(statusBadge, isOffline ? '离线' : (isReachable ? '在线' : '待机'));

		var w = c.wireless;
		if (isOffline) {
			accessBadge.className = 'mf-badge-sm muted';
			var lastAcc = (c.access && c.access !== '历史记录') ? c.access.replace(/^Wi-Fi\s*·\s*/i, 'Wi-Fi ') : '离线终端';
			setText(accessBadge, lastAcc);
			durationBadge.style.display = '';
			setText(durationBadge, '最后在线：' + formatLastSeenText(c.last_seen, item.nowSec));
		} else if (w) {
			accessBadge.className = 'mf-badge-sm info';
			var genLabel = w.wifi_gen ? (w.wifi_gen + ' · ') : 'Wi-Fi · ';
			setText(accessBadge, genLabel + w.band);
			if (w.connected_time != null) {
				durationBadge.style.display = '';
				setText(durationBadge, '已连接 ' + formatDuration(w.connected_time));
			} else {
				durationBadge.style.display = 'none';
			}
		} else {
			accessBadge.className = 'mf-badge-sm muted';
			setText(accessBadge, '有线接入');
			durationBadge.style.display = 'none';
		}

		setText(ipChipText, c.ip || '—');
		setText(macChipText, c.mac || '—');

		// Traffic & 7-day history
		renderTrafficCard(item);

		// Quality 2x2 grid
		var connsCount = c.conns != null ? c.conns : 0;
		var dhcpSub = c.dhcp_expires != null
			? ('DHCP 剩余 ' + formatDuration(c.dhcp_expires))
			: (c.dhcp_static ? '已配置静态绑定' : '无 DHCP 租约');
		var openConnsFn = function() {
			var target = c.mac || c.ip;
			var meta = { returnDeviceMac: c.mac, returnDeviceName: c.name || c.ip || c.mac };
			close();
			if (callbacks && callbacks.onViewConnections)
				callbacks.onViewConnections(target, meta);
		};

		var tiles = [];
		if (isOffline) {
			setText(qualityTitle, '离线状态');
			tiles.push(makeQualityTile('最后在线', [
				el('strong', 'mf-dr-qval', formatLastSeenText(c.last_seen, item.nowSec))
			], '上次接入：' + (c.access || '历史记录')));
			tiles.push(makeQualityTile('DHCP 状态', [
				el('strong', 'mf-dr-qval', c.dhcp_static ? '静态绑定' : (c.dhcp_expires != null ? '租约有效' : '无活跃租约'))
			], dhcpSub));
		} else if (w) {
			setText(qualityTitle, '无线连接');
			var sq = signalQuality(w.signal);
			tiles.push(makeQualityTile('信号强度', [
				createSignalBarsSvg(sq.bars, sq.cls),
				el('strong', 'mf-dr-qval', w.signal != null ? (w.signal + ' dBm') : '—'),
				el('span', 'mf-badge-sm ' + sq.cls, sq.text)
			], w.noise != null ? ('底噪 ' + w.noise + ' dBm') : '无线信号强度'));

			var specMain = w.wifi_gen || ('Wi-Fi ' + w.band);
			var specSubParts = [];
			if (w.mhz) specSubParts.push(w.mhz + ' MHz');
			if (w.nss) specSubParts.push(w.nss + '×' + w.nss + ' MIMO');
			if (!specSubParts.length) specSubParts.push(w.band);
			tiles.push(makeQualityTile('无线规格', [
				el('strong', 'mf-dr-qval', specMain)
			], specSubParts.join(' · ')));

			var rxStr = w.rx_rate != null ? ('↓ ' + Math.round(w.rx_rate) + ' Mbps') : '—';
			var txStr = w.tx_rate != null ? ('↑ ' + Math.round(w.tx_rate) + ' Mbps · 物理协商') : '物理协商速率';
			tiles.push(makeQualityTile('物理协商速率', [
				el('strong', 'mf-dr-qval', rxStr)
			], txStr));

			tiles.push(makeQualityTile('活跃连接', [
				el('strong', 'mf-dr-qval', connsCount + ' 条'),
				el('span', 'mf-dr-qlink', '查看明细 ›')
			], dhcpSub, openConnsFn));
		} else {
			setText(qualityTitle, '连接状态');
			tiles.push(makeQualityTile('接入方式', [
				helpers.icon('wired', 'mf-ico'),
				el('strong', 'mf-dr-qval', '有线接入')
			], '接口 ' + (c.device || 'br-lan')));

			tiles.push(makeQualityTile('活跃连接', [
				el('strong', 'mf-dr-qval', connsCount + ' 条'),
				el('span', 'mf-dr-qlink', '查看明细 ›')
			], dhcpSub, openConnsFn));
		}
		qualityGrid.replaceChildren.apply(qualityGrid, tiles);

		// Network info
		if (c.ipv6) {
			ipv6Row.style.display = '';
			setText(ipv6Val, c.ipv6);
			dom.setTooltip(ipv6Row, '点击复制 IPv6 地址', 'top');
		} else {
			ipv6Row.style.display = 'none';
		}
		setText(allocVal, c.dhcp_static ? 'DHCP 静态绑定' : (c.dhcp_expires != null ? 'DHCP 动态分配' : '静态地址 / 未知'));
		if (c.custom_name && c.hostname && c.hostname !== c.custom_name) {
			origHostRow.style.display = '';
			setText(origHostVal, c.hostname);
		} else {
			origHostRow.style.display = 'none';
		}

		setText(viewConnsText, '查看该设备连接 (' + connsCount + ')');
	}

	function open(item, triggerEl) {
		currentMac = item.client.mac;
		lastRealtimeSig = null;
		lastDailySig = null;
		// Context-aware default: offline devices have 0 live rate, so show 7-day history when available
		var c = item.client || {};
		var isOffline = c.online === false || c.state === 'OFFLINE';
		chartMode = (isOffline && Array.isArray(item.dailySeries) && item.dailySeries.length) ? 'daily' : 'realtime';
		staticPanel.reset();
		toggleEdit(false);
		render(item);
		if (!isOpen) {
			previousFocus = triggerEl || document.activeElement;
			isOpen = true;
			if (helpers && helpers.lockScroll)
				helpers.lockScroll();
		}
		backdrop.style.display = 'flex';
		requestAnimationFrame(function() {
			if (!isOpen) return;
			backdrop.classList.add('is-open');
			if (typeof closeBtn.focus === 'function')
				closeBtn.focus({ preventScroll: true });
		});
		if (callbacks && callbacks.onChange)
			callbacks.onChange(currentMac);
	}

	function sync(list) {
		if (!isOpen || !currentMac)
			return;
		var found = (list || []).find(function(d) { return d.client.mac === currentMac; });
		if (found)
			render(found);
	}

	function close() {
		if (!isOpen)
			return;
		isOpen = false;
		if (helpers && helpers.closeSelects)
			helpers.closeSelects();
		if (helpers && helpers.unlockScroll)
			helpers.unlockScroll();
		currentMac = null;
		staticPanel.reset();
		toggleEdit(false);
		backdrop.classList.remove('is-open');
		setTimeout(function() {
			if (!isOpen)
				backdrop.style.display = 'none';
		}, 200);
		if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
			try { previousFocus.focus({ preventScroll: true }); } catch (e) {}
		}
		previousFocus = null;
		if (callbacks && callbacks.onChange)
			callbacks.onChange(null);
	}

	return {
		open: open,
		sync: sync,
		close: close,
		handleEscape: handleEscape,
		isOpen: function() { return isOpen; },
		currentMac: function() { return currentMac; }
	};
}

return baseclass.extend({ createDeviceDrawer: createDeviceDrawer });
