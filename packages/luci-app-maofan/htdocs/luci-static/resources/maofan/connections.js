'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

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

function createConnectionsModal(hostRoot, api, helpers) {
	var isOpen = false;
	var paused = false;
	var loading = false;
	var timer = null;
	var searchTimer = null;
	var state = { ip: '', proto: 'all', status: 'all', q: '' };

	var backdrop = el('div', 'mf-overlay-backdrop mf-modal-backdrop');
	backdrop.style.display = 'none';
	var modal = el('div', 'mf-modal');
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

	var header = add(el('div', 'mf-modal-head'), [
		add(el('div', 'mf-modal-title-wrap'), [
			helpers.icon('link', 'mf-card-ico'),
			el('h3', '', '实时连接监控'),
			totalPill
		]),
		add(el('div', 'mf-modal-actions'), [pauseBtn, refreshBtn, closeBtn])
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
			fetchData();
		};
		protoBtns[item[0]] = b;
		protoSeg.appendChild(b);
	});

	var stateSeg = el('div', 'mf-seg');
	var stateBtns = {};
	[['all', '全部状态'], ['established', '已建立'], ['closing', '等待关闭']].forEach(function(item) {
		var b = el('button', 'mf-seg-btn' + (item[0] === 'all' ? ' is-active' : ''), item[1]);
		b.type = 'button';
		b.onclick = function() {
			state.status = item[0];
			updateFilterButtons();
			fetchData();
		};
		stateBtns[item[0]] = b;
		stateSeg.appendChild(b);
	});

	var searchInput = el('input', 'mf-cm-search-input');
	searchInput.type = 'search';
	searchInput.placeholder = '搜索设备名、IP 或端口…';
	searchInput.oninput = function() {
		state.q = searchInput.value.trim();
		clearTimeout(searchTimer);
		searchTimer = setTimeout(fetchData, 220);
	};
	var searchBox = add(el('div', 'mf-cm-search'), [
		helpers.icon('search', 'mf-cm-search-ico'),
		searchInput
	]);

	var toolbar = add(el('div', 'mf-cm-toolbar'), [
		add(el('div', 'mf-cm-filters'), [protoSeg, stateSeg]),
		searchBox
	]);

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

	var modalBody = add(el('div', 'mf-cm-body'), [summaryRow, devSection, toolbar, tableWrap]);
	add(modal, [header, modalBody, footerNote]);
	backdrop.appendChild(modal);
	hostRoot.appendChild(backdrop);

	function updatePauseBtn() {
		pauseBtn.replaceChildren(
			helpers.icon(paused ? 'play' : 'pause', 'mf-btn-ico'),
			el('span', '', paused ? '继续刷新' : '暂停刷新')
		);
		pauseBtn.classList.toggle('is-paused', paused);
	}
	updatePauseBtn();

	function updateFilterButtons() {
		Object.keys(protoBtns).forEach(function(k) {
			protoBtns[k].classList.toggle('is-active', state.proto === k);
		});
		Object.keys(stateBtns).forEach(function(k) {
			stateBtns[k].classList.toggle('is-active', state.status === k);
		});
	}

	pauseBtn.onclick = function() {
		paused = !paused;
		updatePauseBtn();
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

	function renderData(data) {
		var sum = data.summary || {};
		var total = sum.total || 0;
		var max = sum.max || 0;
		setText(totalPill, '共 ' + total.toLocaleString() + ' 条');

		setText(tcpBox.val, (sum.tcp || 0).toLocaleString());
		setText(tcpBox.sub, '已建立 ' + (sum.tcp_established || 0) + ' · 等待关闭 ' + (sum.tcp_closing || 0));

		setText(udpBox.val, (sum.udp || 0).toLocaleString());
		setText(udpBox.sub, '活跃会话 ' + (sum.udp_assured || 0));

		setText(otherBox.val, (sum.other || 0).toLocaleString());
		setText(otherBox.sub, 'ICMP / 其他');

		var pct = max > 0 ? Math.min(100, (total / max) * 100) : 0;
		setText(poolBox.val, pct < 1 && pct > 0 ? pct.toFixed(1) + '%' : Math.round(pct) + '%');
		poolFill.style.width = Math.max(pct > 0 ? 2 : 0, pct).toFixed(1) + '%';
		setText(poolBox.sub, total.toLocaleString() + ' / ' + max.toLocaleString());

		// Render device chips
		var chips = [];
		var allChip = el('button', 'mf-cm-chip' + (!state.ip ? ' is-active' : ''));
		allChip.type = 'button';
		add(allChip, [
			helpers.icon('devices', 'mf-cm-chip-ico'),
			el('span', 'mf-cm-chip-name', '全部设备'),
			el('strong', 'mf-cm-chip-cnt', total.toLocaleString())
		]);
		allChip.onclick = function() {
			state.ip = '';
			fetchData();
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
				fetchData();
			};
			chips.push(chip);
		});
		devChipsWrap.replaceChildren.apply(devChipsWrap, chips);

		// Render connection rows
		var entries = data.entries || [];
		if (!entries.length) {
			var emptyRow = el('tr', 'mf-cm-empty-row');
			var td = el('td', 'mf-note', '当前筛选条件下没有活跃连接');
			td.colSpan = 6;
			emptyRow.appendChild(td);
			tbody.replaceChildren(emptyRow);
		} else {
			var rows = entries.map(function(e) {
				var tr = el('tr');
				var protoCls = e.proto === 'tcp' ? 'info' : (e.proto === 'udp' ? 'ok' : 'muted');
				var protoTd = add(el('td'), [el('span', 'mf-badge-sm ' + protoCls, String(e.proto || '').toUpperCase())]);

				var srcAddr = e.src_ip + (e.src_port != null ? (':' + e.src_port) : '');
				var srcTd = add(el('td', 'mf-cm-src'), [
					el('strong', 'mf-cm-dev', e.device_name || e.src_ip),
					el('span', 'mf-cm-addr', srcAddr)
				]);

				var dstAddr = e.dst_ip + (e.dst_port != null ? (':' + e.dst_port) : '');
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

		var statusNote = paused ? '已暂停自动刷新' : '每 3 秒自动刷新';
		var countNote = data.matched > entries.length
			? ('匹配 ' + data.matched + ' 条，显示前 ' + entries.length + ' 条')
			: ('共显示 ' + entries.length + ' 条匹配连接');
		setText(footerNote, statusNote + ' · ' + countNote);
	}

	async function fetchData() {
		if (!isOpen || loading)
			return;
		loading = true;
		refreshBtn.classList.add('is-spinning');
		clearTimeout(timer);
		try {
			var res = await api.connections({
				ip: state.ip,
				proto: state.proto === 'all' ? '' : state.proto,
				state: state.status === 'all' ? '' : state.status,
				q: state.q,
				limit: 200
			});
			if (isOpen && res && res.summary)
				renderData(res);
		} catch (e) {
			if (isOpen)
				setText(footerNote, '读取连接失败：' + (e.message || e));
		} finally {
			loading = false;
			refreshBtn.classList.remove('is-spinning');
			if (isOpen && !paused)
				timer = setTimeout(fetchData, 3000);
		}
	}

	function open(initialIp) {
		state.ip = initialIp || '';
		state.proto = 'all';
		state.status = 'all';
		state.q = '';
		searchInput.value = '';
		paused = false;
		updatePauseBtn();
		updateFilterButtons();
		if (!isOpen) {
			isOpen = true;
			if (helpers && helpers.lockScroll)
				helpers.lockScroll();
		}
		backdrop.style.display = 'flex';
		modalBody.scrollTop = 0;
		tableWrap.scrollTop = 0;
		requestAnimationFrame(function() {
			backdrop.classList.add('is-open');
		});
		fetchData();
	}

	function close() {
		if (!isOpen)
			return;
		isOpen = false;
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
