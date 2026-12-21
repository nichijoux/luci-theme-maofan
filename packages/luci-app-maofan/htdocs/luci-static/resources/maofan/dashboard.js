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

var VERSION = '1.5.0-r1';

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
	var clientSort = { online: null, offline: null };
	var pendingDevicesAnimate = false;
	var clientTabMode = 'online'; // 'online' | 'offline'
	var trafficPeriodMode = 'today'; // 'today' | 'period' (month)
	var clientFilterOpen = false;
	var clientQuery = '';
	var clientBandFilter = '';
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
	var unregisterPalette = null;

	function renderLoadingSkeleton() {
		// Reuse the theme's first paint while the first snapshot is pending.
		// The app also works under other LuCI themes, which need the fallback below.
		root.setAttribute('data-mf-skel-pending', '1');
		if (typeof window !== 'undefined' && window.mfSkeleton && typeof window.mfSkeleton.renderViewSkeleton === 'function') {
			var shell = el('div', 'mf-skel-shell mf-view-skeleton');
			shell.setAttribute('role', 'status');
			shell.setAttribute('aria-busy', 'true');
			shell.setAttribute('data-mf-skel', 'dashboard');
			shell.appendChild(window.mfSkeleton.renderViewSkeleton('dashboard', '正在读取路由器数据…'));
			root.replaceChildren(shell);
			return;
		}
		function bar(name) { return el('span', 'mf-skel-bar mf-skel-' + name); }
		var skTop = add(el('div', 'mf-skel-top'), [bar('title'), bar('btn')]);
		var skMetrics = el('div', 'mf-card mf-metrics');
		for (var i = 0; i < 2; i++)
			skMetrics.appendChild(add(el('div', 'mf-kpi mf-skel-card'), [bar('sm'), bar('lg'), bar('xs')]));
		var skGraph = add(el('div', 'mf-card mf-traffic-card mf-skel-card'), [
			bar('sm'), add(el('div', 'mf-flow-rates'), [bar('lg'), bar('lg')]), bar('chart')
		]);
		var skInternet = add(el('div', 'mf-card mf-internet-card mf-skel-card'), [bar('sm')]);
		for (var j = 0; j < 6; j++)
			skInternet.appendChild(bar('row'));
		var skClients = add(el('div', 'mf-card mf-skel-card mf-skel-clients'), [
			add(el('div', 'mf-skel-clients-head'), [
				el('span', 'mf-skel-bar mf-skel-sm'),
				el('span', 'mf-skel-bar mf-skel-btn')
			])
		]);
		for (var r = 0; r < 3; r++) {
			skClients.appendChild(add(el('div', 'mf-skel-tbl-row'), [
				el('span', 'mf-skel-bar mf-skel-tbl-cell'),
				el('span', 'mf-skel-bar mf-skel-tbl-cell'),
				el('span', 'mf-skel-bar mf-skel-tbl-cell'),
				el('span', 'mf-skel-bar mf-skel-tbl-cell')
			]));
		}
		var skHardware = add(el('div', 'mf-col-right-bottom'), [
			add(el('div', 'mf-card mf-skel-card'), [bar('sm'), bar('row'), bar('chart'), bar('row')])
		]);
		var skWrap = add(el('div', 'mf-skel-shell'), [skTop,
			add(el('div', 'mf-board'), [skGraph, skMetrics, skClients, skInternet, skHardware])
		]);
		skWrap.setAttribute('aria-busy', 'true');
		skWrap.setAttribute('aria-label', '正在读取路由器数据');
		root.replaceChildren(skWrap);
	}

	function renderInitialError(message) {
		root.removeAttribute('data-mf-skel-pending');
		var retryBtn = el('button', 'mf-btn mf-btn-sm mf-primary', '立即重试');
		retryBtn.type = 'button';
		retryBtn.onclick = function() {
			renderLoadingSkeleton();
			tick();
		};
		var reloadBtn = el('button', 'mf-btn mf-btn-sm', '刷新页面');
		reloadBtn.type = 'button';
		reloadBtn.onclick = function() {
			if (typeof location !== 'undefined' && location.reload)
				location.reload();
		};
		var errCard = add(el('div', 'mf-notice warn mf-init-error'), [
			icon('alert', 'mf-notice-svg'),
			add(el('div', 'mf-init-error-body'), [
				el('strong', '', message || '无法读取路由器状态数据'),
				el('p', 'mf-note', '请检查网络连接或重新登录。'),
				add(el('div', 'mf-init-error-actions'), [retryBtn, reloadBtn])
			])
		]);
		errCard.setAttribute('role', 'alert');
		root.replaceChildren(errCard);
	}

	function setCopyVal(node, value, fallbackText) {
		var raw = value != null ? String(value).trim() : '';
		node.dataset.copyVal = raw;
		node.disabled = !raw;
		if (!node.classList.contains('is-copied'))
			setText(node, raw || (fallbackText || '—'));
	}

	function isPrivateIpv4(ip) {
		if (!ip || typeof ip !== 'string')
			return false;
		return /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip.trim());
	}

	function applyOptimisticDevice(mac, patch) {
		if (!latest || !mac || !patch)
			return;
		var applyToList = function(list) {
			(list || []).forEach(function(c) {
				if (c && c.mac === mac) {
					if (patch.custom_name !== undefined) {
						c.custom_name = patch.custom_name;
						c.name = patch.name || patch.custom_name || c.hostname || c.ip || c.mac;
					}
					if (patch.icon !== undefined)
						c.icon = patch.icon === 'auto' ? '' : patch.icon;
					if (patch.dhcp_static !== undefined)
						c.dhcp_static = patch.dhcp_static;
					if (patch.ip !== undefined && patch.ip)
						c.ip = patch.ip;
				}
			});
		};
		applyToList(latest.clients);
		applyToList(latest.offline_clients);
		updateView(latest);
	}

	function syncClientFilterUi() {
		if (!ui)
			return;
		var hasFilter = !!(clientQuery || clientBandFilter);
		var showBar = clientFilterOpen || hasFilter;
		ui.devFilterBar.style.display = showBar ? '' : 'none';
		ui.devFilterToggle.classList.toggle('is-active', showBar);
		ui.devFilterToggle.setAttribute('aria-expanded', String(showBar));
		ui.devFilterToggle.setAttribute('aria-label', showBar ? '关闭筛选' : '筛选客户端');
		dom.setTooltip(ui.devFilterToggle, showBar ? '清除并关闭筛选' : '筛选客户端', 'top');
		if (ui.devFilterInput.value !== clientQuery)
			ui.devFilterInput.value = clientQuery;
		if (clientBandFilter) {
			setText(ui.devBandChip, clientBandFilter + ' ×');
			ui.devBandChip.style.display = '';
			ui.devBandChip.setAttribute('aria-label', '取消 ' + clientBandFilter + ' 筛选');
		} else {
			ui.devBandChip.style.display = 'none';
		}
		ui.devFilterClearBtn.style.display = hasFilter ? '' : 'none';
	}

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
		if (!ev.defaultPrevented && !ev.isComposing && ev.key === 'Escape') {
			if (settingsModal && settingsModal.isOpen())
				settingsModal.close();
			else if (releaseUpdate && releaseUpdate.isOpen())
				releaseUpdate.close();
			else if (connModal && connModal.isOpen())
				connModal.close();
			else if (deviceDrawer && deviceDrawer.isOpen()) {
				if (typeof deviceDrawer.handleEscape === 'function')
					deviceDrawer.handleEscape();
				else
					deviceDrawer.close();
			}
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
		if (ui && ui.cancelReboot)
			ui.cancelReboot();
		if (unregisterPalette) {
			unregisterPalette();
			unregisterPalette = null;
		}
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
			dom.toast({ message: '正在检测 NAT 类型…', tone: 'info', duration: 2400 });
			schedule(300);
		} catch (e) {
			errorText = '无法开始检测：' + (e.message || e);
			dom.toast({ message: errorText, tone: 'danger', duration: 4500 });
			if (latest)
				updateView(latest);
		}
	}

	function ensureSkeleton() {
		if (ui)
			return ui;
		root.removeAttribute('data-mf-skel-pending');

		ui = layout.create(root, api, {
			onError: function(message) {
				errorText = message;
				if (latest) updateView(latest);
			},
			onRetry: function() {
				errorText = '';
				if (latest) updateView(latest);
				schedule(40);
			},
			openConnections: function() { if (connModal) connModal.open(''); },
			triggerNat: triggerNat,
			setTrafficView: function(key) {
				if (trafficView === key) return;
				trafficView = key;
				if (latest) updateView(latest);
			},
			showOnlineClients: function() {
				clientTabMode = 'online';
				clientQuery = clientBandFilter = '';
				clientFilterOpen = false;
				if (latest) updateView(latest);
			},
			sortClients: function(key) {
				var prev = clientSort[clientTabMode];
				clientSort[clientTabMode] = !prev || prev.key !== key ? { key: key, direction: -1 }
					: prev.direction === -1 ? { key: key, direction: 1 } : null;
				if (latest) updateView(latest);
			},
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
			toggleClientFilter: function() {
				clientFilterOpen = !(clientFilterOpen || clientQuery || clientBandFilter);
				if (!clientFilterOpen && (clientQuery || clientBandFilter)) {
					clientQuery = clientBandFilter = '';
					if (latest) updateView(latest);
				}
				syncClientFilterUi();
				if (clientFilterOpen) ui.devFilterInput.focus();
			},
			setClientQuery: function(q) {
				clientQuery = String(q || '');
				syncClientFilterUi();
				if (latest) updateView(latest);
			},
			setClientBand: function(band) {
				clientBandFilter = String(band || '');
				if (clientBandFilter) {
					clientTabMode = 'online';
					clientFilterOpen = true;
				}
				syncClientFilterUi();
				if (latest) updateView(latest);
			},
			clearClientFilter: function(collapse) {
				clientQuery = '';
				clientBandFilter = '';
				if (collapse) {
					clientFilterOpen = false;
					ui.devFilterToggle.focus();
				}
				syncClientFilterUi();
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
		var updateHelpers = Object.assign({}, overlayHelpers, {
			updateStart: api.updateStart,
			updateStatus: api.updateStatus
		});
		releaseUpdate = releaseUpdates.create(root, VERSION, updateHelpers);
		ui.topLeft.appendChild(releaseUpdate.trigger);
		var settingsHelpers = Object.assign({}, overlayHelpers, {
			version: VERSION,
			checkUpdate: function() {
				return releaseUpdate.checkNow(latest && latest.update);
			},
			openUpdate: function() {
				releaseUpdate.openLatest(false);
			},
			startUpdate: typeof api.updateStart === 'function' ? function() {
				releaseUpdate.openLatest(true);
			} : null
		});
		settingsModal = settingsDialog.create(root, api.settingsSave, settingsHelpers, onSettingsSaved);
		connModal = connections.createConnectionsModal(root, api, overlayHelpers, {
			onReturnDevice: function(mac) {
				var found = allDeviceList.find(function(item) { return item.client.mac === mac; });
				if (found && deviceDrawer)
					deviceDrawer.open(found);
			}
		});
		deviceDrawer = drawer.createDeviceDrawer(root, api, overlayHelpers, {
			onViewConnections: function(target, deviceMeta) {
				if (connModal)
					connModal.open(target, deviceMeta);
			},
			onOptimisticUpdate: function(mac, patch) {
				applyOptimisticDevice(mac, patch);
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

		panelRenderer = panels.create(ui, {
			onSelectBand: function(band) {
				clientBandFilter = band || '';
				if (clientBandFilter) {
					clientTabMode = 'online';
					clientFilterOpen = true;
					if (ui.devicesCard && typeof ui.devicesCard.scrollIntoView === 'function')
						dom.scrollToSection(ui.devicesCard);
				}
				syncClientFilterUi();
				if (latest) updateView(latest);
			}
		});
		deviceTable = devices.create(ui, rowMap, function(mac, triggerEl) {
			var found = allDeviceList.find(function(item) { return item.client.mac === mac; });
			if (found && deviceDrawer) deviceDrawer.open(found, triggerEl);
		});

		if (typeof window !== 'undefined' && window.mfCommandPalette && typeof window.mfCommandPalette.registerProvider === 'function') {
			unregisterPalette = window.mfCommandPalette.registerProvider('dashboard', function() {
				var cmds = [
					{
						id: 'dash:connections',
						group: '仪表盘',
						title: '实时连接',
						keywords: '连接 监控 关系图 conntrack connections graph',
						badge: '仪表盘',
						priority: 90,
						run: function() { if (connModal) connModal.open(''); }
					},
					{
						id: 'dash:filter-clients',
						group: '仪表盘',
						title: '筛选客户端',
						keywords: '筛选 搜索 设备 客户端 filter search clients',
						badge: '客户端',
						priority: 85,
						run: function() {
							clientFilterOpen = true;
							syncClientFilterUi();
							if (ui.devicesCard && ui.devicesCard.scrollIntoView)
								dom.scrollToSection(ui.devicesCard);
							setTimeout(function() { ui.devFilterInput.focus(); }, 40);
						}
					},
					{
						id: 'dash:nat',
						group: '仪表盘',
						title: '重新检测 NAT 类型',
						keywords: 'nat stun 公网 ip 刷新 检测',
						badge: '网络',
						priority: 75,
						run: triggerNat
					},
					{
						id: 'dash:reboot',
						group: '仪表盘',
						title: '重启路由器',
						subtitle: '5 秒内可取消',
						keywords: '重启 复位 reboot restart router',
						badge: '系统',
						priority: 60,
						run: function() { if (ui && ui.triggerReboot) ui.triggerReboot(); }
					}
				];
				allDeviceList.forEach(function(item) {
					var c = item.client;
					var isOff = c.online === false || c.state === 'OFFLINE';
					var rateSub = isOff ? '' : ('↓ ' + core.rate(item.rx) + ' · ↑ ' + core.rate(item.tx));
					cmds.push({
						id: 'dash:dev:' + c.mac,
						group: '设备',
						title: c.name || c.ip || c.mac,
						subtitle: [c.ip || c.mac, c.access || '', rateSub].filter(Boolean).join(' · '),
						keywords: [c.name, c.hostname, c.ip, c.ipv6, c.mac, c.access, '设备 终端 静态 ip device client'].filter(Boolean).join(' '),
						badge: isOff ? '离线' : '在线',
						priority: isOff ? 15 : 40,
						run: function() {
							if (deviceDrawer)
								deviceDrawer.open(item);
						}
					});
				});
				return cmds;
			});
		}
		return ui;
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
				if (t && p && t.period !== p.period) p = null;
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
		if (s.update_running && typeof releaseUpdate.syncRunning === 'function')
			releaseUpdate.syncRunning(true);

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
		setText(ui.statusDevText, (s.clients || []).length + ' 台在线');
		setText(ui.statusUptimeText, '已运行 ' + formatUptime(s.uptime));
		if (ui.statusActionLink)
			ui.statusActionLink.style.display = (wanSummary.state === 'down' || wanSummary.state === 'partial') ? '' : 'none';

		if (errorText) {
			var staleSuffix = '';
			if (lastTickTime) {
				var staleSec = Math.max(0, Math.floor(Date.now() / 1000) - lastTickTime);
				if (staleSec >= 6)
					staleSuffix = '（数据停留在 ' + staleSec + ' 秒前）';
			}
			setText(ui.errorMsgEl, errorText + staleSuffix);
			ui.errorEl.style.display = '';
		} else {
			ui.errorEl.style.display = 'none';
		}

		panelRenderer.updateTraffic(trafficView, samples, s.traffic_stats, rates, wanSummary, uplink);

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
		var natNote = isMultiWan ? (activeWan.label || activeWan.name) : uplink.natNote;
		if (activeNat && activeNat.time) {
			var ageMin = Math.max(0, Math.floor((s.time - activeNat.time) / 60));
			var ageText = ageMin < 1 ? '刚刚' : (ageMin < 60 ? (ageMin + ' 分钟前') : (Math.floor(ageMin / 60) + ' 小时前'));
			natNote = isMultiWan ? (natNote + ' · ' + ageText) : ageText;
		}
		setText(ui.natNote, natNote);
		ui.natBtn.disabled = !!s.nat_running;
		ui.natBtn.classList.toggle('is-spinning', !!s.nat_running);
		dom.setTooltip(ui.natCard, '');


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
					var btn = el('button', 'mf-seg-btn mf-wan-tab-btn');
					dom.setPressed(btn, active);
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
		setCopyVal(ui.wanIpEl, activeWan && activeWan.ip);
		setCopyVal(ui.pubIpEl, activeNat && activeNat.public_ip);
		setCopyVal(ui.gwEl, activeWan && activeWan.gateway);
		var wanIpStr = (activeWan && activeWan.ip) ? String(activeWan.ip).trim() : '';
		var pubIpStr = (activeNat && activeNat.public_ip) ? String(activeNat.public_ip).trim() : '';
		if (wanIpStr && pubIpStr) {
			if (wanIpStr === pubIpStr) {
				ui.pubIpTag.className = 'mf-badge-sm ok mf-pub-tag';
				setText(ui.pubIpTag, '公网直连');
				ui.pubIpTag.style.display = '';
			} else if (isPrivateIpv4(wanIpStr)) {
				ui.pubIpTag.className = 'mf-badge-sm warn mf-pub-tag';
				setText(ui.pubIpTag, '经上级 NAT');
				ui.pubIpTag.style.display = '';
			} else {
				ui.pubIpTag.style.display = 'none';
			}
		} else {
			ui.pubIpTag.style.display = 'none';
		}
		var lat = activeWan && activeWan.gateway_latency_ms;
		if (lat != null && Number.isFinite(lat)) {
			var latText = lat < 1 ? '<1 ms' : (Math.round(lat) + ' ms');
			var latCls = lat <= 15 ? 'ok' : (lat <= 50 ? 'warn' : 'danger');
			ui.gwLatPill.className = 'mf-badge-sm mf-gw-lat-pill ' + latCls;
			setText(ui.gwLatPill, latText);
			dom.setTooltip(ui.gwLatPill, '路由器到默认网关 ' + activeWan.gateway + ' 的 ICMP 往返延迟', 'top');
		} else {
			var canProbe = wanUp && activeWan.gateway;
			var unavailable = canProbe && activeWan.gateway_latency_miss >= 3;
			ui.gwLatPill.className = 'mf-badge-sm muted mf-gw-lat-pill';
			setText(ui.gwLatPill, unavailable ? '不可用' : (canProbe ? '检测中' : '—'));
			dom.setTooltip(ui.gwLatPill, unavailable ? '网关连续 3 次或以上未响应 ICMP 探测，可能已禁用 Ping。'
				: (canProbe ? '等待网关延迟探测' : '当前没有可探测的 IPv4 网关'), 'top');
		}
		var dnsList = ((activeWan && activeWan.dns) || []).slice(0, 2);
		var dnsKey = dnsList.join(',');
		if (ui.dnsEl.dataset.dnsKey !== dnsKey) {
			ui.dnsEl.dataset.dnsKey = dnsKey;
			if (dnsList.length) {
				ui.dnsEl.replaceChildren.apply(ui.dnsEl, dnsList.map(function(ip) {
					var chip = el('button', 'mf-dns-chip is-copyable', ip);
					chip.type = 'button';
					dom.setTooltip(chip, '点击复制 DNS ' + ip, 'top');
					chip.onclick = function() {
						copyText(ip).then(function(ok) {
							if (!ok) return;
							chip.classList.add('is-copied');
							setText(chip, '已复制 ✓');
							clearTimeout(chip._copyTimer);
							chip._copyTimer = setTimeout(function() {
								chip.classList.remove('is-copied');
								setText(chip, ip);
							}, 1300);
						});
					};
					return chip;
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
		dom.setPressed(ui.periodBtnMonth, trafficPeriodMode === 'period');
		dom.setPressed(ui.periodBtnToday, trafficPeriodMode === 'today');
		setText(ui.sortButtons.total, (trafficPeriodMode === 'today' ? '今日' : periodLabel) + '流量');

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
				periodLabel: (t && t.period) || periodLabel,
				periodFallback: !!(t && t.period && t.period !== periodLabel),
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
		dom.setPressed(ui.tabOnlineBtn, clientTabMode === 'online');
		dom.setPressed(ui.tabOfflineBtn, clientTabMode === 'offline');

		var isOfflineTab = clientTabMode === 'offline';
		var baseList = isOfflineTab ? offlineList : onlineList;
		var qNorm = clientQuery.trim().toLowerCase();
		var hasActiveFilter = !!(qNorm || clientBandFilter);
		var activeList = hasActiveFilter ? baseList.filter(function(item) {
			var c = item.client || {};
			if (clientBandFilter) {
				var accStr = String(c.access || '') + ' ' + String((c.wireless && c.wireless.band) || '');
				if (accStr.toLowerCase().indexOf(clientBandFilter.toLowerCase()) === -1)
					return false;
			}
			if (qNorm) {
				var hay = [c.name, c.hostname, c.ip, c.mac, c.access, c.ipv6].filter(Boolean).join(' ').toLowerCase();
				if (hay.indexOf(qNorm) === -1)
					return false;
			}
			return true;
		}) : baseList;
		syncClientFilterUi();
		var acctAvail = !!(s.accounting && s.accounting.available);
		var animateToggle = pendingDevicesAnimate;
		pendingDevicesAnimate = false;
		deviceTable.update(activeList, isOfflineTab, s.time, acctAvail, {
			showAllDevices: showAllDevices || hasActiveFilter,
			selectedMac: selectedMac,
			trafficPeriodMode: trafficPeriodMode,
			animateToggle: animateToggle,
			sort: clientSort[clientTabMode],
			filtered: hasActiveFilter
		});
		if (deviceDrawer) deviceDrawer.sync(allDeviceList);
		if (hasActiveFilter && !activeList.length) {
			setText(ui.emptyClientsText, '没有匹配的客户端');
			ui.emptyClientsResetBtn.style.display = '';
		} else {
			setText(ui.emptyClientsText, isOfflineTab ? '暂无离线客户端记录' : '暂无在线客户端');
			ui.emptyClientsResetBtn.style.display = 'none';
		}
		ui.emptyClientsEl.style.display = activeList.length ? 'none' : '';
		ui.nlbwNoticeEl.style.display = (s.accounting && s.accounting.available) ? 'none' : '';
		ui.offloadNotice.update(s.features);

		ui.hardware.update(s);

		panelRenderer.updateRadios(s.radios, clientBandFilter);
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
				renderInitialError(errorText);
			}
		} finally {
			busy = false;
			schedule(myEpoch !== settingsEpoch ? 80 : 3000);
		}
	}

	renderLoadingSkeleton();
	tick();
	return cleanup;
}

return baseclass.extend({ mount: mount });
