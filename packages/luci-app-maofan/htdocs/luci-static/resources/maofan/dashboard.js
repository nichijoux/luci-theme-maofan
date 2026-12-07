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
'require maofan.board_info as boardInfo';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var icon = icons.icon;
var formatUptime = format.formatUptime;
var formatWanProto = format.formatWanProto;
var guessDeviceIcon = format.guessDeviceIcon;
var copyText = dom.copyText;

var VERSION = '1.4.5-r1';

function mount(root, api) {
	var control = controls.create();
	var deviceBase = null;
	var fallbackDeviceRates = {};
	var last = null;
	var lastWanDevice = null;
	var selectedWanName = null;
	var samples = [];
	var trafficView = '15m'; // '15m' | 'today' | '7d'
	var showAllDevices = false;
	var pendingDevicesAnimate = false;
	var clientTabMode = 'online'; // 'online' | 'offline'
	var trafficPeriodMode = 'today'; // 'today' | 'period' (month)
	var stopped = false;
	var busy = false;
	var first = true;
	var needHistory = true;
	var lastTickTime = 0;
	var timer = null;
	var latest = null;
	var errorText = '';
	var ui = null;
	var panelRenderer = null;
	var deviceTable = null;
	var rowMap = new Map();
	var allDeviceList = [];
	var selectedMac = null;
	var connModal = null;
	var deviceDrawer = null;
	var releaseUpdate = null;
	var settingsModal = null;
	var settingsEpoch = 0;

	var css = document.getElementById('maofan-dashboard-css');
	if (!css) {
		css = document.createElement('link');
		css.id = 'maofan-dashboard-css';
		document.head.appendChild(css);
	}
	css._maofanUsers = (css._maofanUsers || 0) + 1;
	css.rel = 'stylesheet';
	css.href = (typeof L !== 'undefined' ? L.resource() : '/resources') + '/maofan/dashboard.css?v=' + VERSION;
	root.classList.add('mf-dashboard');

	var observer = new MutationObserver(function() {
		if (!root.isConnected && !first)
			cleanup();
	});
	observer.observe(document.body, { childList: true, subtree: true });

	function onKeyDown(ev) {
		if (ev.key === 'Escape') {
			if (settingsModal && settingsModal.isOpen())
				settingsModal.close();
			else if (releaseUpdate && releaseUpdate.isOpen())
				releaseUpdate.close();
			else if (connModal && connModal.isOpen())
				connModal.close();
			else if (deviceDrawer && deviceDrawer.isOpen())
				deviceDrawer.close();
		}
	}
	document.addEventListener('keydown', onKeyDown);

	function onVisibilityChange() {
		if (stopped || document.hidden)
			return;
		var nowSec = Math.floor(Date.now() / 1000);
		if (lastTickTime && (nowSec - lastTickTime) > 15)
			needHistory = true;
		schedule(100);
	}
	document.addEventListener('visibilitychange', onVisibilityChange);

	function onOpenSettingsEvent(ev) {
		if (ev && typeof ev.preventDefault === 'function')
			ev.preventDefault();
		if (settingsModal)
			settingsModal.open(latest && latest.settings);
	}
	window.addEventListener('maofan-open-settings', onOpenSettingsEvent);

	function cleanup() {
		if (stopped) return;
		stopped = true;
		control.closeSelects();
		if (ui && ui.chart) ui.chart.destroy();
		if (--css._maofanUsers === 0) css.remove();
		clearTimeout(timer);
		observer.disconnect();
		document.removeEventListener('visibilitychange', onVisibilityChange);
		document.removeEventListener('keydown', onKeyDown);
		window.removeEventListener('maofan-open-settings', onOpenSettingsEvent);
		if (settingsModal)
			settingsModal.close();
		if (releaseUpdate)
			releaseUpdate.destroy();
		if (connModal)
			connModal.close();
		if (deviceDrawer)
			deviceDrawer.close();
	}

	function onSettingsSaved(settings) {
		if (stopped)
			return;
		settingsEpoch++;
		if (settings) {
			if (latest)
				latest.settings = Object.assign({}, latest.settings || {}, settings);
			if (settings.nav_layout === 'top') {
				document.documentElement.setAttribute('data-nav', 'top');
				document.querySelectorAll('#topmenu li.mf-branch.mf-open').forEach(function(branch) {
					branch.classList.remove('mf-open');
					var link = branch.querySelector(':scope > a');
					if (link)
						link.setAttribute('aria-expanded', 'false');
					var sub = branch.querySelector(':scope > ul.dropdown-menu');
					if (sub) {
						sub.style.height = '';
						sub.style.transition = '';
					}
				});
			} else {
				document.documentElement.removeAttribute('data-nav');
			}
			if (typeof settings.brand_title === 'string' && settings.brand_title) {
				document.querySelectorAll('.mf-brand-name').forEach(function(node) {
					setText(node, settings.brand_title);
				});
			}
			if (latest) {
				if (latest.update && settings.update_check !== undefined)
					latest.update = Object.assign({}, latest.update, { enabled: settings.update_check !== false });
				if (releaseUpdate && settings.update_check !== undefined)
					releaseUpdate.syncEnabled(settings.update_check !== false, latest.update);
				updateView(latest);
			}
		}
		selectedWanName = null;
		needHistory = true;
		samples = [];
		schedule(300);
	}

	async function triggerNat() {
		try {
			await api.nat();
			errorText = '';
			schedule(300);
		} catch (e) {
			errorText = '无法开始检测：' + (e.message || e);
			if (latest) {
				if (latest.update && settings.update_check !== undefined)
					latest.update = Object.assign({}, latest.update, { enabled: settings.update_check !== false });
				if (releaseUpdate && settings.update_check !== undefined)
					releaseUpdate.syncEnabled(settings.update_check !== false, latest.update);
				updateView(latest);
			}
		}
	}

	function ensureSkeleton() {
		if (ui)
			return ui;

		ui = layout.create(root, api, {
			onError: function(message) {
				errorText = message;
				if (latest) updateView(latest);
			},
			openConnections: function() { if (connModal) connModal.open(''); },
			triggerNat: triggerNat,
			setTrafficView: function(key) { trafficView = key; renderTrafficChart(); },
			setClientTab: function(mode) {
				clientTabMode = mode;
				showAllDevices = false;
				pendingDevicesAnimate = false;
				if (latest) updateView(latest);
			},
			setTrafficPeriod: function(mode) {
				trafficPeriodMode = mode;
				if (latest) updateView(latest);
			},
			toggleDevices: function() {
				showAllDevices = !showAllDevices;
				pendingDevicesAnimate = true;
				if (latest) updateView(latest);
			},
			onFeatures: function(features) {
				if (stopped) return;
				settingsEpoch++;
				if (latest) latest.features = features;
				ui.offloadNotice.update(features);
				if (!busy) schedule(80);
			}
		});

		var overlayHelpers = {
			icon: icon,
			guessIcon: guessDeviceIcon,
			lockScroll: control.lockScroll,
			unlockScroll: control.unlockScroll,
			createSelect: control.createSelect,
			closeSelects: control.closeSelects,
			copyText: copyText,
			formatWanProto: formatWanProto
		};
		releaseUpdate = releaseUpdates.create(root, VERSION, overlayHelpers);
		ui.topLeft.appendChild(releaseUpdate.trigger);
		var settingsHelpers = Object.assign({}, overlayHelpers, {
			version: VERSION,
			checkUpdate: function() {
				return releaseUpdate.checkNow(latest && latest.update);
			},
			openUpdate: function() {
				releaseUpdate.openLatest();
			}
		});
		settingsModal = settingsDialog.create(root, api.settingsSave, settingsHelpers, onSettingsSaved);
		connModal = connections.createConnectionsModal(root, api, overlayHelpers);
		deviceDrawer = drawer.createDeviceDrawer(root, api, overlayHelpers, {
			onViewConnections: function(target) {
				if (connModal)
					connModal.open(target);
			},
			onSaved: function() {
				schedule(80);
			},
			onChange: function(mac) {
				selectedMac = mac;
				rowMap.forEach(function(entry, key) {
					entry.tr.classList.toggle('is-selected', key === selectedMac);
				});
			}
		});

		panelRenderer = panels.create(ui);
		deviceTable = devices.create(ui, rowMap, function(mac) {
			var found = allDeviceList.find(function(item) { return item.client.mac === mac; });
			if (found && deviceDrawer) deviceDrawer.open(found);
		});
		return ui;
	}

	function renderTrafficChart() {
		if (!ui)
			return;
		Object.keys(ui.trafficViewBtns).forEach(function(k) {
			ui.trafficViewBtns[k].classList.toggle('is-active', trafficView === k);
		});
		var stats = latest && latest.traffic_stats;
		if (trafficView === 'today' || trafficView === '7d') {
			var arr = trafficView === 'today'
				? ((stats && stats.hourly) || [])
				: ((stats && stats.daily) || []);
			var sumAll = 0;
			arr.forEach(function(p) { sumAll += (p[0] || 0) + (p[1] || 0); });
			setText(ui.trafficSubEl, (trafficView === 'today' ? '今日共 ' : '7 天共 ') + core.bytes(sumAll));
			ui.trafficSubEl.style.display = '';
			ui.chart.updateBars(trafficView, stats);
		} else {
			ui.trafficSubEl.style.display = 'none';
			ui.chart.update(samples, 900);
		}
	}

	function ingestSamples(s) {
		var wanKey = (Array.isArray(s.wans) && s.wans.length > 1)
			? s.wans.map(function(w) { return w.name; }).join(',')
			: (s.wan && s.wan.device);
		if (lastWanDevice != null && wanKey != null && wanKey !== lastWanDevice)
			samples = [];
		if (wanKey != null)
			lastWanDevice = wanKey;

		if (s.history && Array.isArray(s.history.wan)) {
			samples = core.mergeHistory(samples, s.history.wan, s.time, 900);
			needHistory = false;
		}

		var prev = s._previous || null;
		var dt = prev ? s.uptime - prev.uptime : 0;
		var rx = core.delta(s.counters && s.counters.rx, prev && prev.counters && prev.counters.rx, dt);
		var tx = core.delta(s.counters && s.counters.tx, prev && prev.counters && prev.counters.tx, dt);

		var pointTime = s.time;
		if (rx == null && s.latest_rate && s.latest_rate.rx != null) {
			rx = s.latest_rate.rx;
			tx = s.latest_rate.tx;
			if (s.latest_rate.time)
				pointTime = s.latest_rate.time;
		}

		if (rx != null || !samples.length)
			samples = core.mergeHistory(samples, [{ time: pointTime, rx: rx, tx: tx }], s.time, 900);

		return { rx: rx, tx: tx };
	}

	function resolveDeviceRates(s) {
		var totals = (s.accounting && s.accounting.totals) || {};
		var cachedRates = s.accounting && s.accounting.rates;

		if (cachedRates && typeof cachedRates === 'object' && Object.keys(cachedRates).length > 0)
			return cachedRates;

		if (!deviceBase || s.uptime < deviceBase.uptime) {
			deviceBase = s;
			fallbackDeviceRates = {};
		} else if (s.uptime - deviceBase.uptime >= 30) {
			var sec = s.uptime - deviceBase.uptime;
			var prevTotals = (deviceBase.accounting && deviceBase.accounting.totals) || {};
			(s.clients || []).forEach(function(client) {
				var t = totals[client.mac];
				var p = prevTotals[client.mac];
				fallbackDeviceRates[client.mac] = {
					rx: core.delta(t && t.rx, p && p.rx, sec, 120),
					tx: core.delta(t && t.tx, p && p.tx, sec, 120),
					h: []
				};
			});
			deviceBase = s;
		}
		return fallbackDeviceRates;
	}

	function updateView(s) {
		if (stopped) return;
		ensureSkeleton();
		var rates = (s === latest)
			? (samples.length ? samples[samples.length - 1] : { rx: null, tx: null })
			: ingestSamples(s);

		latest = s;

		setText(ui.modelEl, boardInfo.model(s.board));
		if (s.update)
			releaseUpdate.check(s.update);

		var wanSummary = core.summarizeWans(s.wans, s.wan);
		var isMultiWan = wanSummary.total > 1;
		var activeWan = core.pickActiveWan(wanSummary.list, selectedWanName, s.wan) || s.wan;
		selectedWanName = activeWan ? activeWan.name : null;
		var activeNat = isMultiWan
			? (activeWan && activeWan.nat)
			: ((activeWan && activeWan.nat !== undefined) ? activeWan.nat : s.nat);
		var uplink = core.uplink(activeWan || s.wan);

		ui.statusEl.classList.toggle('is-down', wanSummary.state === 'down');
		ui.statusEl.classList.toggle('is-warn', wanSummary.state === 'partial');
		ui.statusDot.classList.toggle('is-down', wanSummary.state === 'down');
		ui.statusDot.classList.toggle('is-warn', wanSummary.state === 'partial');
		var statusWanText;
		if (isMultiWan) {
			if (wanSummary.state === 'ok')
				statusWanText = wanSummary.total === 2 ? '双 WAN 正常' : ('多 WAN 正常（' + wanSummary.online + '/' + wanSummary.total + '）');
			else if (wanSummary.state === 'partial')
				statusWanText = 'WAN 部分在线（' + wanSummary.online + '/' + wanSummary.total + ' · ' + wanSummary.offlineNames.join(', ') + ' 离线）';
			else
				statusWanText = 'WAN 均未连接';
		} else {
			statusWanText = uplink.status;
		}
		setText(ui.statusWanText, statusWanText);
		setText(ui.wanIpLabel, isMultiWan ? 'WAN IPv4' : uplink.ipLabel);
		setText(ui.natTitleEl, isMultiWan ? 'NAT 类型' : uplink.natTitle);
		setText(ui.statusDevText, (s.clients || []).length + ' 台在线客户端');
		setText(ui.statusUptimeText, '已运行 ' + formatUptime(s.uptime));

		if (errorText) {
			setText(ui.errorEl, errorText);
			ui.errorEl.style.display = '';
		} else {
			ui.errorEl.style.display = 'none';
		}

		// KPI: Download & Upload with separated numeric/unit typography
		var downP = core.rateParts(rates.rx);
		setText(ui.downNum, downP.num);
		setText(ui.downUnit, downP.unit);

		var upP = core.rateParts(rates.tx);
		setText(ui.upNum, upP.num);
		setText(ui.upUnit, upP.unit);

		if (!isMultiWan) {
			ui.downNote.className = 'mf-note';
			ui.upNote.className = 'mf-note';
			setText(ui.downNote, uplink.rxNote);
			setText(ui.upNote, uplink.txNote);
			dom.setTooltip(ui.downNote, '');
			dom.setTooltip(ui.upNote, '');
		} else {
			var downParts = [];
			var upParts = [];
			var hasPerWanRate = false;
			wanSummary.list.forEach(function(w) {
				var lbl = w.label || w.name;
				if (!w.up) {
					downParts.push(lbl + ' 离线');
					upParts.push(lbl + ' 离线');
				} else if (w.rate && w.rate.rx != null) {
					hasPerWanRate = true;
					downParts.push(lbl + ' ' + core.rate(w.rate.rx));
					upParts.push(lbl + ' ' + core.rate(w.rate.tx));
				}
			});
			ui.downNote.className = 'mf-note mf-kpi-note-multi';
			ui.upNote.className = 'mf-note mf-kpi-note-multi';
			var downNoteText = hasPerWanRate ? downParts.join(' · ') : '多 WAN 聚合接收速率';
			var upNoteText = hasPerWanRate ? upParts.join(' · ') : '多 WAN 聚合发送速率';
			setText(ui.downNote, downNoteText);
			setText(ui.upNote, upNoteText);
			dom.setTooltip(ui.downNote, downNoteText, 'top');
			dom.setTooltip(ui.upNote, upNoteText, 'top');
		}

		// KPI: Connections with progress bar
		var cCount = s.connections && s.connections.count;
		var cMax = s.connections && s.connections.max;
		setText(ui.connNum, cCount == null ? '—' : cCount.toLocaleString());
		setText(ui.connMax, cMax ? (' / ' + cMax.toLocaleString()) : '');
		var cPct = (cCount != null && cMax > 0) ? Math.min(100, (cCount / cMax) * 100) : 0;
		ui.connFill.style.width = Math.max(cPct > 0 ? 2 : 0, cPct).toFixed(1) + '%';
		ui.connFill.className = 'mf-bar-fill ' + (cPct >= 85 ? 'mf-bar-danger' : (cPct >= 65 ? 'mf-bar-warn' : 'mf-bar-down'));
		setText(ui.connPct, cPct < 1 && cPct > 0 ? cPct.toFixed(1) + '%' : Math.round(cPct) + '%');

		// KPI: NAT badge (unified Chinese labels, no hover tooltip)
		var natMap = {
			open: { text: '公网直连', cls: 'ok' },
			'full-cone': { text: 'NAT1 · 全锥形', cls: 'ok' },
			restricted: { text: 'NAT2 · 受限锥形', cls: 'info' },
			'port-restricted': { text: 'NAT3 · 端口受限', cls: 'warn' },
			symmetric: { text: 'NAT4 · 对称形', cls: 'danger' },
			unknown: { text: '无法完整判定', cls: 'muted' }
		};
		var natInfo;
		if (s.nat_running)
			natInfo = { text: '检测中…', cls: 'info' };
		else if (activeNat && s.time - activeNat.time > 86400)
			natInfo = { text: '检测已过期', cls: 'muted' };
		else if (activeNat && activeNat.type === 'unknown' && activeNat.error && activeNat.error.indexOf('maofan-stun') >= 0)
			natInfo = { text: '需在线检测', cls: 'muted' };
		else
			natInfo = natMap[(activeNat || {}).type] || { text: '尚未检测', cls: 'muted' };

		var longNatBadge = natInfo.text.length >= 16;
		ui.natBadge.className = 'mf-badge ' + natInfo.cls + (longNatBadge ? ' is-compact' : '');
		setText(ui.natBadge, natInfo.text);
		var natNote = isMultiWan ? ((activeWan.label || activeWan.name) + ' · stun6.gou.fan') : 'stun6.gou.fan';
		if (activeNat && activeNat.time) {
			var ageMin = Math.max(0, Math.floor((s.time - activeNat.time) / 60));
			var ageText = ageMin < 1 ? '刚刚' : (ageMin < 60 ? (ageMin + ' 分钟前') : (Math.floor(ageMin / 60) + ' 小时前'));
			natNote = (isMultiWan ? (activeWan.label || activeWan.name) : uplink.natNote) + ' · ' + ageText;
		}
		setText(ui.natNote, natNote);
		ui.natBtn.disabled = !!s.nat_running;
		ui.natBtn.classList.toggle('is-spinning', !!s.nat_running);
		dom.setTooltip(ui.natCard, '');

		renderTrafficChart();

		// Hardware ports full-width bar
		panelRenderer.updatePorts(s.ports, s.usb_ports);

		// Internet info (PPPoE = green, DHCP/Static = yellow, offline = red)
		if (isMultiWan) {
			var tabsSig = wanSummary.list.map(function(w) {
				return w.name + ':' + (w.up ? 1 : 0) + ':' + (w.name === selectedWanName ? 1 : 0);
			}).join('|');
			if (ui.wanTabsEl.dataset.sig !== tabsSig) {
				ui.wanTabsEl.dataset.sig = tabsSig;
				ui.wanTabsEl.replaceChildren.apply(ui.wanTabsEl, wanSummary.list.map(function(w) {
					var active = w.name === selectedWanName;
					var btn = el('button', 'mf-seg-btn mf-wan-tab-btn' + (active ? ' is-active' : ''));
					btn.type = 'button';
					dom.setTooltip(btn, w.name + (w.up ? '（在线）' : '（离线）'), 'top');
					add(btn, [
						el('i', 'mf-wan-tab-dot ' + (w.up ? 'is-up' : 'is-down')),
						el('span', '', w.label || w.name)
					]);
					btn.onclick = function() {
						selectedWanName = w.name;
						if (latest)
							updateView(latest);
					};
					return btn;
				}));
			}
			ui.wanTabsEl.style.display = '';
		} else {
			ui.wanTabsEl.style.display = 'none';
		}

		var wanUp = !!(activeWan && activeWan.up);
		var isPppoe = String((activeWan && activeWan.proto) || '').toLowerCase() === 'pppoe';
		ui.wanProtoPill.classList.toggle('is-down', !wanUp);
		ui.wanProtoPill.classList.toggle('is-warn', wanUp && !isPppoe && !uplink.bypass);
		ui.wanProtoDot.classList.toggle('is-up', wanUp);
		setText(ui.wanProtoText, !wanUp ? '未联网' : (uplink.proto || formatWanProto(activeWan && activeWan.proto)));
		dom.setTooltip(ui.wanProtoPill, uplink.role === 'lan'
			? ('旁路由：经 LAN 口接入上游网络 · ' + formatWanProto(activeWan && activeWan.proto))
			: ('上网方式：' + formatWanProto(activeWan && activeWan.proto)), 'top');
		setText(ui.wanIpEl, activeWan && activeWan.ip);
		setText(ui.pubIpEl, activeNat && activeNat.public_ip);
		setText(ui.gwEl, activeWan && activeWan.gateway);
		var lat = activeWan && activeWan.gateway_latency_ms;
		if (lat != null && Number.isFinite(lat)) {
			var latText = lat < 1 ? '<1 ms' : (Math.round(lat) + ' ms');
			var latCls = lat <= 15 ? 'ok' : (lat <= 50 ? 'warn' : 'danger');
			ui.gwLatPill.className = 'mf-badge-sm mf-gw-lat-pill ' + latCls;
			setText(ui.gwLatPill, latText);
			dom.setTooltip(ui.gwLatPill, '路由器到默认网关 ' + activeWan.gateway + ' 的 ICMP 往返延迟', 'top');
		} else {
			ui.gwLatPill.className = 'mf-badge-sm muted mf-gw-lat-pill';
			setText(ui.gwLatPill, wanUp ? '检测中' : '—');
			dom.setTooltip(ui.gwLatPill, '等待首次网关延迟探测', 'top');
		}
		var dnsList = ((activeWan && activeWan.dns) || []).slice(0, 2);
		var dnsKey = dnsList.join(',');
		if (ui.dnsEl.dataset.dnsKey !== dnsKey) {
			ui.dnsEl.dataset.dnsKey = dnsKey;
			if (dnsList.length) {
				ui.dnsEl.replaceChildren.apply(ui.dnsEl, dnsList.map(function(ip) {
					return el('span', 'mf-dns-chip', ip);
				}));
			} else {
				ui.dnsEl.replaceChildren(el('span', 'mf-row-val is-muted', '—'));
			}
		}
		var v6Addr = (activeWan && activeWan.ipv6_addr) || null;
		var v6Prefix = (activeWan && activeWan.ipv6_prefix) || null;
		var v6Primary = v6Addr || v6Prefix || (activeWan && activeWan.ipv6) || null;
		var v6Key = (v6Primary || '') + '|' + (v6Prefix || '');
		if (ui.ipv6El.dataset.v6Key !== v6Key) {
			ui.ipv6El.dataset.v6Key = v6Key;
			if (v6Primary) {
				var addrBtn = el('button', 'mf-ipv6-addr', v6Primary);
				addrBtn.type = 'button';
				dom.setTooltip(addrBtn, '点击复制 IPv6 地址', 'top');
				addrBtn.onclick = function() {
					copyText(v6Primary).then(function(ok) {
						if (!ok) return;
						var orig = v6Primary;
						addrBtn.classList.add('is-copied');
						setText(addrBtn, '已复制 ✓');
						setTimeout(function() {
							addrBtn.classList.remove('is-copied');
							setText(addrBtn, orig);
						}, 1400);
					});
				};
				var nodes = [addrBtn];
				if (v6Prefix && v6Prefix !== v6Primary) {
					var prefBtn = el('button', 'mf-ipv6-prefix', 'PD ' + v6Prefix);
					prefBtn.type = 'button';
					dom.setTooltip(prefBtn, '点击复制 IPv6 PD 前缀', 'top');
					prefBtn.onclick = function() {
						copyText(v6Prefix).then(function(ok) {
							if (!ok) return;
							var origP = 'PD ' + v6Prefix;
							prefBtn.classList.add('is-copied');
							setText(prefBtn, '已复制前缀 ✓');
							setTimeout(function() {
								prefBtn.classList.remove('is-copied');
								setText(prefBtn, origP);
							}, 1400);
						});
					};
					nodes.push(prefBtn);
				}
				ui.ipv6El.replaceChildren.apply(ui.ipv6El, nodes);
			} else {
				ui.ipv6El.replaceChildren(el('span', 'mf-row-val is-muted', '未获取地址'));
			}
		}

		var status = core.ipStatus(activeWan, activeNat, s.time);
		dom.setTooltip(ui.pubIpEl, status.text, 'top');

		// Clients (Online & Offline)
		var acc = s.accounting || {};
		var periodLabel = acc.period || '本月';
		setText(ui.periodBtnMonth, periodLabel);
		ui.periodBtnMonth.classList.toggle('is-active', trafficPeriodMode === 'period');
		ui.periodBtnToday.classList.toggle('is-active', trafficPeriodMode === 'today');
		setText(ui.totalColTh, (trafficPeriodMode === 'today' ? '今日' : periodLabel) + '流量');

		var totals = acc.totals || {};
		var todayTotals = acc.today || {};
		var dailyDates = (acc.daily && acc.daily.dates) || [];
		var dailyByMac = (acc.daily && acc.daily.by_mac) || {};
		var deviceRates = resolveDeviceRates(s);

		function wrapClientItem(client, isOff) {
			var t = totals[client.mac];
			var todayT = todayTotals[client.mac] || { rx: 0, tx: 0 };
			var r = isOff ? {} : (deviceRates[client.mac] || {});
			return {
				client: client,
				ouiIcons: !!(s.settings && s.settings.oui_icons),
				t: t,
				todayT: todayT,
				nowSec: s.time,
				periodLabel: periodLabel,
				dailyDates: dailyDates,
				dailySeries: dailyByMac[client.mac] || [],
				rx: r.rx,
				tx: r.tx,
				history: r.h || []
			};
		}

		var onlineList = (s.clients || []).map(function(c) { return wrapClientItem(c, false); }).sort(function(a, b) {
			var diff = ((b.rx || 0) + (b.tx || 0)) - ((a.rx || 0) + (a.tx || 0));
			if (diff !== 0)
				return diff;
			var ta = trafficPeriodMode === 'today'
				? (a.todayT.rx + a.todayT.tx)
				: (a.t ? (a.t.rx + a.t.tx) : 0);
			var tb = trafficPeriodMode === 'today'
				? (b.todayT.rx + b.todayT.tx)
				: (b.t ? (b.t.rx + b.t.tx) : 0);
			return tb - ta;
		});

		var offlineList = (s.offline_clients || []).map(function(c) { return wrapClientItem(c, true); });
		allDeviceList = onlineList.concat(offlineList);

		setText(ui.tabOnlineBtn, '在线 ' + onlineList.length);
		setText(ui.tabOfflineBtn, '离线 ' + offlineList.length);
		ui.tabOnlineBtn.classList.toggle('is-active', clientTabMode === 'online');
		ui.tabOfflineBtn.classList.toggle('is-active', clientTabMode === 'offline');

		var isOfflineTab = clientTabMode === 'offline';
		var activeList = isOfflineTab ? offlineList : onlineList;
		var acctAvail = !!(s.accounting && s.accounting.available);
		var animateToggle = pendingDevicesAnimate;
		pendingDevicesAnimate = false;
		deviceTable.update(activeList, isOfflineTab, s.time, acctAvail, {
			showAllDevices: showAllDevices,
			selectedMac: selectedMac,
			trafficPeriodMode: trafficPeriodMode,
			animateToggle: animateToggle
		});
		if (deviceDrawer) deviceDrawer.sync(allDeviceList);
		setText(ui.emptyClientsEl, isOfflineTab ? '暂无离线客户端记录' : '暂无在线客户端');
		ui.emptyClientsEl.style.display = activeList.length ? 'none' : '';
		ui.nlbwNoticeEl.style.display = (s.accounting && s.accounting.available) ? 'none' : '';
		ui.offloadNotice.update(s.features);

		ui.hardware.update(s);

		panelRenderer.updateRadios(s.radios);
	}

	function schedule(ms) {
		clearTimeout(timer);
		if (!stopped)
			timer = setTimeout(tick, ms);
	}

	async function tick() {
		if (stopped || busy)
			return;
		if (document.hidden) {
			schedule(5000);
			return;
		}
		busy = true;
		var myEpoch = settingsEpoch;
		try {
			var askHistory = needHistory;
			var s = await api.snapshot(askHistory);
			if (stopped || myEpoch !== settingsEpoch)
				return;
			if (!s || !s.board || !s.wan)
				throw Error('数据接口不可用');
			errorText = '';
			s._previous = last;
			updateView(s);
			last = Object.assign({}, s, { _previous: null, history: null });
			lastTickTime = s.time || Math.floor(Date.now() / 1000);
			if (first && window.location && window.location.hash === '#settings') {
				if (window.history && window.history.replaceState)
					window.history.replaceState(null, '', window.location.pathname + window.location.search);
				if (settingsModal)
					settingsModal.open(latest && latest.settings);
			}
			first = false;
		} catch (e) {
			if (stopped || myEpoch !== settingsEpoch)
				return;
			errorText = '数据更新失败：' + (e.message || e);
			if (latest) {
				updateView(latest);
			} else {
				root.replaceChildren(el('div', 'mf-notice warn', errorText));
			}
		} finally {
			busy = false;
			schedule(myEpoch !== settingsEpoch ? 80 : 3000);
		}
	}

	root.appendChild(el('p', 'mf-note', '正在读取路由器数据…'));
	tick();
	return cleanup;
}

return baseclass.extend({ mount: mount });
