'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.connections as connections';
'require maofan.drawer as drawer';
'require maofan.icons as icons';
'require maofan.dom as dom';
'require maofan.format as format';
'require maofan.dashboard_controls as controls';
'require maofan.dashboard_devices as devices';
'require maofan.dashboard_panels as panels';
'require maofan.dashboard_layout as layout';
'require maofan.release_updates as releaseUpdates';
'require maofan.settings_dialog as settingsDialog';

const { el, btn, add, setText, show, copyText } = dom;
const { formatUptime, formatWanProto, guessDeviceIcon } = format;
const VERSION = '1.4.1-r6';
const NAT_MAP = {
	open: { text: '公网直连', cls: 'ok' }, 'full-cone': { text: 'NAT1 · 全锥形', cls: 'ok' },
	restricted: { text: 'NAT2 · 受限锥形', cls: 'info' }, 'port-restricted': { text: 'NAT3 · 端口受限', cls: 'warn' },
	symmetric: { text: 'NAT4 · 对称形', cls: 'danger' }, unknown: { text: '无法完整判定', cls: 'muted' }
};

function makeCopyBtn(cls, label, val, title, doneText) {
	const b = btn(cls, label, () => copyText(val).then(ok => {
		if (!ok) return;
		b.classList.add('is-copied');
		setText(b, doneText);
		setTimeout(() => { b.classList.remove('is-copied'); setText(b, label); }, 1400);
	}), { title });
	return b;
}

function mount(root, api) {
	const control = controls.create(), rowMap = new Map();
	let deviceBase = null, fallbackRates = {}, last = null, lastWanDev = null, selectedWan = null;
	let samples = [], trafficView = '15m', showAll = false, clientTab = 'online', periodMode = 'today';
	let stopped = false, busy = false, first = true, needHistory = true, lastTickTime = 0, timer = null;
	let latest = null, errorText = '', ui = null, panelRenderer = null, deviceTable = null, allDevices = [];
	let selectedMac = null, connModal = null, deviceDrawer = null, releaseUpdate = null, settingsModal = null, epoch = 0;

	let css = document.getElementById('maofan-dashboard-css');
	if (!css) { css = el('link', '', null, { id: 'maofan-dashboard-css' }); document.head.appendChild(css); }
	css._maofanUsers = (css._maofanUsers || 0) + 1;
	css.rel = 'stylesheet';
	css.href = `${typeof L !== 'undefined' ? L.resource() : '/resources'}/maofan/dashboard.css?v=${VERSION}-5`;
	root.classList.add('mf-dashboard');

	let observerTarget = document.body;
	const observer = new MutationObserver(() => {
		if (!root.isConnected && !first) return cleanup();
		if (root.isConnected && root.parentNode && observerTarget !== root.parentNode) {
			observer.disconnect();
			observerTarget = root.parentNode;
			observer.observe(observerTarget, { childList: true });
		}
	});
	observer.observe(document.body, { childList: true, subtree: true });

	const onKeyDown = ev => {
		if (ev.key !== 'Escape') return;
		const top = [settingsModal, releaseUpdate, connModal, deviceDrawer].find(m => m && m.isOpen());
		if (top) top.close();
	};
	const onVis = () => {
		if (stopped || document.hidden) return;
		if (lastTickTime && Math.floor(Date.now() / 1000) - lastTickTime > 15) needHistory = true;
		schedule(100);
	};
	const onOpenSettings = ev => {
		if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
		if (settingsModal) settingsModal.open(latest && latest.settings);
	};
	document.addEventListener('keydown', onKeyDown);
	document.addEventListener('visibilitychange', onVis);
	window.addEventListener('maofan-open-settings', onOpenSettings);

	function cleanup() {
		if (stopped) return;
		stopped = true;
		control.closeSelects();
		if (ui && ui.chart) ui.chart.destroy();
		if (--css._maofanUsers === 0) css.remove();
		clearTimeout(timer);
		observer.disconnect();
		document.removeEventListener('visibilitychange', onVis);
		document.removeEventListener('keydown', onKeyDown);
		window.removeEventListener('maofan-open-settings', onOpenSettings);
		if (releaseUpdate) releaseUpdate.destroy();
		[settingsModal, connModal, deviceDrawer].forEach(m => m && m.close());
	}

	function onSettingsSaved(settings) {
		if (stopped) return;
		epoch++;
		if (settings) {
			if (latest) latest.settings = Object.assign({}, latest.settings || {}, settings);
			if (settings.nav_layout === 'top') {
				document.documentElement.setAttribute('data-nav', 'top');
				document.querySelectorAll('#topmenu li.mf-branch.mf-open').forEach(b => {
					b.classList.remove('mf-open');
					const link = b.querySelector(':scope > a'), sub = b.querySelector(':scope > ul.dropdown-menu');
					if (link) link.setAttribute('aria-expanded', 'false');
					if (sub) sub.style.height = sub.style.transition = '';
				});
			} else document.documentElement.removeAttribute('data-nav');
			if (typeof settings.brand_title === 'string' && settings.brand_title)
				document.querySelectorAll('.mf-brand-name').forEach(n => setText(n, settings.brand_title));
			if (latest) updateView(latest);
		}
		selectedWan = null; needHistory = true; samples = [];
		schedule(300);
	}

	async function triggerNat() {
		try { await api.nat(); errorText = ''; schedule(300); }
		catch (e) { errorText = `无法开始检测：${e.message || e}`; if (latest) updateView(latest); }
	}

	function ensureSkeleton() {
		if (ui) return ui;
		const refresh = () => latest && updateView(latest);
		ui = layout.create(root, api, {
			onError: msg => { errorText = msg; refresh(); },
			openConnections: () => connModal && connModal.open(''),
			triggerNat,
			setTrafficView: key => { trafficView = key; renderTrafficChart(); },
			setClientTab: mode => { clientTab = mode; showAll = false; refresh(); },
			setTrafficPeriod: mode => { periodMode = mode; refresh(); },
			toggleDevices: () => { showAll = !showAll; refresh(); },
			onFeatures: f => { if (stopped) return; epoch++; if (latest) latest.features = f; if (!busy) schedule(80); }
		});
		const helpers = Object.assign({ icon: icons.icon, guessIcon: guessDeviceIcon, copyText, formatWanProto }, control);
		releaseUpdate = releaseUpdates.create(root, VERSION, helpers);
		ui.topLeft.appendChild(releaseUpdate.trigger);
		settingsModal = settingsDialog.create(root, api.settingsSave, helpers, onSettingsSaved);
		connModal = connections.createConnectionsModal(root, api, helpers);
		deviceDrawer = drawer.createDeviceDrawer(root, api, helpers, {
			onViewConnections: target => connModal && connModal.open(target),
			onSaved: () => schedule(80),
			onChange: mac => { selectedMac = mac; rowMap.forEach((e, k) => e.tr.classList.toggle('is-selected', k === selectedMac)); }
		});
		panelRenderer = panels.create(ui);
		deviceTable = devices.create(ui, rowMap, mac => {
			const found = allDevices.find(item => item.client.mac === mac);
			if (found && deviceDrawer) deviceDrawer.open(found);
		});
		return ui;
	}

	function renderTrafficChart() {
		if (!ui) return;
		Object.keys(ui.trafficViewBtns).forEach(k => ui.trafficViewBtns[k].classList.toggle('is-active', trafficView === k));
		const stats = latest && latest.traffic_stats;
		if (trafficView === 'today' || trafficView === '7d') {
			const arr = (stats && (trafficView === 'today' ? stats.hourly : stats.daily)) || [];
			const sumAll = arr.reduce((sum, p) => sum + (p[0] || 0) + (p[1] || 0), 0);
			setText(ui.trafficSubEl, `${trafficView === 'today' ? '今日共 ' : '7 天共 '}${core.bytes(sumAll)}`);
			show(ui.trafficSubEl, true);
			ui.chart.updateBars(trafficView, stats);
		} else {
			show(ui.trafficSubEl, false);
			ui.chart.update(samples, 900);
		}
	}

	function ingestSamples(s) {
		const wanKey = Array.isArray(s.wans) && s.wans.length > 1 ? s.wans.map(w => w.name).join(',') : (s.wan && s.wan.device);
		if (lastWanDev != null && wanKey != null && wanKey !== lastWanDev) samples = [];
		if (wanKey != null) lastWanDev = wanKey;
		if (s.history && Array.isArray(s.history.wan)) { samples = core.mergeHistory(samples, s.history.wan, s.time, 900); needHistory = false; }
		const prev = s._previous || null, dt = prev ? s.uptime - prev.uptime : 0;
		let rx = core.delta(s.counters && s.counters.rx, prev && prev.counters && prev.counters.rx, dt);
		let tx = core.delta(s.counters && s.counters.tx, prev && prev.counters && prev.counters.tx, dt);
		let ptTime = s.time;
		if (rx == null && s.latest_rate && s.latest_rate.rx != null) {
			rx = s.latest_rate.rx; tx = s.latest_rate.tx;
			if (s.latest_rate.time) ptTime = s.latest_rate.time;
		}
		if (rx != null || !samples.length) samples = core.mergeSample(samples, { time: ptTime, rx, tx }, s.time, 900);
		return { rx, tx };
	}

	function compareDevices(a, b) {
		const diff = ((b.rx || 0) + (b.tx || 0)) - ((a.rx || 0) + (a.tx || 0));
		if (diff !== 0) return diff;
		const sum = d => periodMode === 'today' ? d.todayT.rx + d.todayT.tx : (d.t ? d.t.rx + d.t.tx : 0);
		return sum(b) - sum(a);
	}

	function topDevices(list, limit) {
		const top = [];
		for (const item of list) {
			let lo = 0, hi = top.length;
			while (lo < hi) { const mid = (lo + hi) >>> 1; if (compareDevices(item, top[mid]) < 0) hi = mid; else lo = mid + 1; }
			if (lo >= limit) continue;
			top.splice(lo, 0, item);
			if (top.length > limit) top.pop();
		}
		return top;
	}

	function resolveDeviceRates(s) {
		const totals = (s.accounting && s.accounting.totals) || {}, cached = s.accounting && s.accounting.rates;
		if (cached && typeof cached === 'object' && Object.keys(cached).length > 0) return cached;
		if (!deviceBase || s.uptime < deviceBase.uptime) { deviceBase = s; fallbackRates = {}; }
		else if (s.uptime - deviceBase.uptime >= 30) {
			const sec = s.uptime - deviceBase.uptime, prevTotals = (deviceBase.accounting && deviceBase.accounting.totals) || {};
			for (const c of s.clients || []) {
				const t = totals[c.mac], p = prevTotals[c.mac];
				fallbackRates[c.mac] = { rx: core.delta(t && t.rx, p && p.rx, sec, 120), tx: core.delta(t && t.tx, p && p.tx, sec, 120), h: [] };
			}
			deviceBase = s;
		}
		return fallbackRates;
	}

	function updateView(s) {
		if (stopped) return;
		ensureSkeleton();
		const rates = s === latest ? (samples[samples.length - 1] || { rx: null, tx: null }) : ingestSamples(s);
		latest = s;

		setText(ui.modelEl, (s.board && s.board.model) || 'OpenWrt');
		if (s.update) releaseUpdate.check(s.update);

		const ws = core.summarizeWans(s.wans, s.wan), multi = ws.total > 1;
		const wan = core.pickActiveWan(ws.list, selectedWan, s.wan) || s.wan;
		selectedWan = wan ? wan.name : null;
		const nat = multi ? (wan && wan.nat) : (wan && wan.nat !== undefined ? wan.nat : s.nat);
		const ul = core.uplink(wan || s.wan);

		[ui.statusEl, ui.statusDot].forEach(n => { n.classList.toggle('is-down', ws.state === 'down'); n.classList.toggle('is-warn', ws.state === 'partial'); });
		setText(ui.statusWanText, multi
			? (ws.state === 'ok' ? (ws.total === 2 ? '双 WAN 正常' : `多 WAN 正常（${ws.online}/${ws.total}）`)
				: ws.state === 'partial' ? `WAN 部分在线（${ws.online}/${ws.total} · ${ws.offlineNames.join(', ')} 离线）` : 'WAN 均未连接')
			: ul.status);
		setText(ui.wanIpLabel, multi ? 'WAN IPv4' : ul.ipLabel);
		setText(ui.natTitleEl, multi ? 'NAT 类型' : ul.natTitle);
		setText(ui.statusDevText, `${(s.clients || []).length} 台在线客户端`);
		setText(ui.statusUptimeText, `已运行 ${formatUptime(s.uptime)}`);
		show(ui.errorEl, !!errorText);
		if (errorText) setText(ui.errorEl, errorText);

		const dp = core.rateParts(rates.rx), up = core.rateParts(rates.tx);
		setText(ui.downNum, dp.num); setText(ui.downUnit, dp.unit);
		setText(ui.upNum, up.num); setText(ui.upUnit, up.unit);
		if (!multi) {
			ui.downNote.className = ui.upNote.className = 'mf-note';
			setText(ui.downNote, ul.rxNote); setText(ui.upNote, ul.txNote);
			ui.downNote.removeAttribute('title'); ui.upNote.removeAttribute('title');
		} else {
			const dParts = [], uParts = [];
			let hasPer = false;
			for (const w of ws.list) {
				const l = w.label || w.name;
				if (!w.up) { dParts.push(`${l} 离线`); uParts.push(`${l} 离线`); }
				else if (w.rate && w.rate.rx != null) { hasPer = true; dParts.push(`${l} ${core.rate(w.rate.rx)}`); uParts.push(`${l} ${core.rate(w.rate.tx)}`); }
			}
			ui.downNote.className = ui.upNote.className = 'mf-note mf-kpi-note-multi';
			const dn = hasPer ? dParts.join(' · ') : '多 WAN 聚合接收速率', un = hasPer ? uParts.join(' · ') : '多 WAN 聚合发送速率';
			setText(ui.downNote, dn); setText(ui.upNote, un); ui.downNote.title = dn; ui.upNote.title = un;
		}

		const cCount = s.connections && s.connections.count, cMax = s.connections && s.connections.max;
		const cPct = cCount != null && cMax > 0 ? Math.min(100, (cCount / cMax) * 100) : 0;
		setText(ui.connNum, cCount == null ? '—' : cCount.toLocaleString());
		setText(ui.connMax, cMax ? ` / ${cMax.toLocaleString()}` : '');
		ui.connFill.style.width = `${Math.max(cPct > 0 ? 2 : 0, cPct).toFixed(1)}%`;
		ui.connFill.className = `mf-bar-fill ${cPct >= 85 ? 'mf-bar-danger' : (cPct >= 65 ? 'mf-bar-warn' : 'mf-bar-down')}`;
		setText(ui.connPct, cPct < 1 && cPct > 0 ? `${cPct.toFixed(1)}%` : `${Math.round(cPct)}%`);

		const natInfo = s.nat_running ? { text: '检测中…', cls: 'info' }
			: nat && s.time - nat.time > 86400 ? { text: '检测已过期', cls: 'muted' }
			: nat && nat.type === 'unknown' && nat.error && nat.error.includes('maofan-stun') ? { text: '需在线检测', cls: 'muted' }
			: NAT_MAP[(nat || {}).type] || { text: '尚未检测', cls: 'muted' };
		ui.natBadge.className = `mf-badge ${natInfo.cls}${natInfo.text.length >= 16 ? ' is-compact' : ''}`;
		setText(ui.natBadge, natInfo.text);
		const wanLbl = wan && (wan.label || wan.name);
		let natNote = multi ? `${wanLbl} · stun6.gou.fan` : 'stun6.gou.fan';
		if (nat && nat.time) {
			const m = Math.max(0, Math.floor((s.time - nat.time) / 60));
			natNote = `${multi ? wanLbl : ul.natNote} · ${m < 1 ? '刚刚' : (m < 60 ? `${m} 分钟前` : `${Math.floor(m / 60)} 小时前`)}`;
		}
		setText(ui.natNote, natNote);
		ui.natBtn.disabled = !!s.nat_running;
		ui.natBtn.classList.toggle('is-spinning', !!s.nat_running);
		ui.natCard.removeAttribute('title');

		renderTrafficChart();
		panelRenderer.updatePorts(s.ports, s.usb_ports);

		show(ui.wanTabsEl, multi);
		if (multi) {
			const sig = ws.list.map(w => `${w.name}:${w.up ? 1 : 0}:${w.name === selectedWan ? 1 : 0}`).join('|');
			if (ui.wanTabsEl.dataset.sig !== sig) {
				ui.wanTabsEl.dataset.sig = sig;
				ui.wanTabsEl.replaceChildren(...ws.list.map(w => add(
					btn(`mf-seg-btn mf-wan-tab-btn${w.name === selectedWan ? ' is-active' : ''}`, null, () => { selectedWan = w.name; if (latest) updateView(latest); }, { title: `${w.name}${w.up ? '（在线）' : '（离线）'}` }),
					[el('i', `mf-wan-tab-dot ${w.up ? 'is-up' : 'is-down'}`), el('span', '', w.label || w.name)]
				)));
			}
		}

		const wanUp = !!(wan && wan.up), protoStr = formatWanProto(wan && wan.proto);
		ui.wanProtoPill.classList.toggle('is-down', !wanUp);
		ui.wanProtoPill.classList.toggle('is-warn', wanUp && String((wan && wan.proto) || '').toLowerCase() !== 'pppoe' && !ul.bypass);
		ui.wanProtoDot.classList.toggle('is-up', wanUp);
		setText(ui.wanProtoText, !wanUp ? '未联网' : (ul.proto || protoStr));
		ui.wanProtoPill.title = ul.role === 'lan' ? `旁路由：经 LAN 口接入上游网络 · ${protoStr}` : `上网方式：${protoStr}`;
		setText(ui.wanIpEl, wan && wan.ip); setText(ui.pubIpEl, nat && nat.public_ip); setText(ui.gwEl, wan && wan.gateway);

		const lat = wan && wan.gateway_latency_ms;
		if (lat != null && Number.isFinite(lat)) {
			ui.gwLatPill.className = `mf-badge-sm mf-gw-lat-pill ${lat <= 15 ? 'ok' : (lat <= 50 ? 'warn' : 'danger')}`;
			setText(ui.gwLatPill, lat < 1 ? '<1 ms' : `${Math.round(lat)} ms`);
			ui.gwLatPill.title = `路由器到默认网关 ${wan.gateway} 的 ICMP 往返延迟`;
		} else {
			ui.gwLatPill.className = 'mf-badge-sm muted mf-gw-lat-pill';
			setText(ui.gwLatPill, wanUp ? '检测中' : '—');
			ui.gwLatPill.title = '等待首次网关延迟探测';
		}

		const dnsList = ((wan && wan.dns) || []).slice(0, 2), dnsKey = dnsList.join(',');
		if (ui.dnsEl.dataset.dnsKey !== dnsKey) {
			ui.dnsEl.dataset.dnsKey = dnsKey;
			ui.dnsEl.replaceChildren(...(dnsList.length ? dnsList.map(ip => el('span', 'mf-dns-chip', ip)) : [el('span', 'mf-row-val is-muted', '—')]));
		}
		const v6Pref = (wan && wan.ipv6_prefix) || null, v6Main = (wan && wan.ipv6_addr) || v6Pref || (wan && wan.ipv6) || null;
		const v6Key = `${v6Main || ''}|${v6Pref || ''}`;
		if (ui.ipv6El.dataset.v6Key !== v6Key) {
			ui.ipv6El.dataset.v6Key = v6Key;
			if (v6Main) {
				const nodes = [makeCopyBtn('mf-ipv6-addr', v6Main, v6Main, '点击复制 IPv6 地址', '已复制 ✓')];
				if (v6Pref && v6Pref !== v6Main) nodes.push(makeCopyBtn('mf-ipv6-prefix', `PD ${v6Pref}`, v6Pref, '点击复制 IPv6 PD 前缀', '已复制前缀 ✓'));
				ui.ipv6El.replaceChildren(...nodes);
			} else ui.ipv6El.replaceChildren(el('span', 'mf-row-val is-muted', '未获取地址'));
		}
		ui.pubIpEl.title = core.ipStatus(wan, nat, s.time).text;

		const acc = s.accounting || {}, pLbl = acc.period || '本月';
		setText(ui.periodBtnMonth, pLbl);
		ui.periodBtnMonth.classList.toggle('is-active', periodMode === 'period');
		ui.periodBtnToday.classList.toggle('is-active', periodMode === 'today');
		setText(ui.totalColTh, `${periodMode === 'today' ? '今日' : pLbl}流量`);

		const totals = acc.totals || {}, todayTotals = acc.today || {};
		const dailyDates = (acc.daily && acc.daily.dates) || [], dailyByMac = (acc.daily && acc.daily.by_mac) || {};
		const devRates = resolveDeviceRates(s);
		const wrap = (client, off) => {
			const r = off ? {} : (devRates[client.mac] || {});
			return {
				client, ouiIcons: !s.settings || s.settings.oui_icons !== false,
				t: totals[client.mac], todayT: todayTotals[client.mac] || { rx: 0, tx: 0 },
				nowSec: s.time, periodLabel: pLbl, dailyDates, dailySeries: dailyByMac[client.mac] || [],
				rx: r.rx, tx: r.tx, history: r.h || []
			};
		};
		const onlineAll = (s.clients || []).map(c => wrap(c, false));
		const onlineList = showAll ? onlineAll.sort(compareDevices) : topDevices(onlineAll, 6);
		const offlineList = (s.offline_clients || []).map(c => wrap(c, true));
		allDevices = onlineAll.concat(offlineList);

		setText(ui.tabOnlineBtn, `在线 ${onlineAll.length}`); setText(ui.tabOfflineBtn, `离线 ${offlineList.length}`);
		ui.tabOnlineBtn.classList.toggle('is-active', clientTab === 'online');
		ui.tabOfflineBtn.classList.toggle('is-active', clientTab === 'offline');

		const isOff = clientTab === 'offline', activeList = isOff ? offlineList : onlineList;
		deviceTable.update(activeList, isOff, s.time, !!acc.available, {
			showAllDevices: showAll, selectedMac, trafficPeriodMode: periodMode, totalCount: isOff ? offlineList.length : onlineAll.length
		});
		if (deviceDrawer) deviceDrawer.sync(allDevices);
		setText(ui.emptyClientsEl, isOff ? '暂无离线客户端记录' : '暂无在线客户端');
		show(ui.emptyClientsEl, !activeList.length);
		show(ui.nlbwNoticeEl, !acc.available);
		ui.hardware.update(s);
		panelRenderer.updateRadios(s.radios);
	}

	const schedule = ms => { clearTimeout(timer); if (!stopped) timer = setTimeout(tick, ms); };

	async function tick() {
		if (stopped || busy) return;
		if (document.hidden) return schedule(5000);
		busy = true;
		const myEpoch = epoch;
		try {
			const s = await api.snapshot(needHistory);
			if (stopped || myEpoch !== epoch) return;
			if (!s || !s.board || !s.wan) throw Error('数据接口不可用');
			errorText = ''; s._previous = last;
			updateView(s);
			last = Object.assign({}, s, { _previous: null, history: null });
			lastTickTime = s.time || Math.floor(Date.now() / 1000);
			if (first && window.location && window.location.hash === '#settings') {
				if (window.history && window.history.replaceState)
					window.history.replaceState(null, '', window.location.pathname + window.location.search);
				if (settingsModal) settingsModal.open(latest && latest.settings);
			}
			first = false;
		} catch (e) {
			if (stopped || myEpoch !== epoch) return;
			errorText = `数据更新失败：${e.message || e}`;
			if (latest) updateView(latest);
			else root.replaceChildren(el('div', 'mf-notice warn', errorText));
		} finally {
			busy = false;
			schedule(myEpoch !== epoch ? 80 : 3000);
		}
	}

	root.appendChild(el('p', 'mf-note', '正在读取路由器数据…'));
	tick();
	return cleanup;
}

return baseclass.extend({ mount });
