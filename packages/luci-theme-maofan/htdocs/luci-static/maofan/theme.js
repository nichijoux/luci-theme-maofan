(function() {
	'use strict';

	// Clear stale LuCI sessionStorage menu cache when theme version changes
	var THEME_VER = '1.3.0-5';
	try {
		if (localStorage.getItem('maofan-menu-ver') !== THEME_VER) {
			sessionStorage.removeItem('luci-session-store');
			localStorage.setItem('maofan-menu-ver', THEME_VER);
		}
	} catch (e) {}

	var root = document.documentElement;
	var modeWrap = document.getElementById('mf-theme-toggle');
	var collapseBtn = document.getElementById('mf-sidebar-toggle');
	var settingsTrigger = document.getElementById('mf-settings-trigger');
	var nav = document.getElementById('topmenu');
	var mobile = document.getElementById('mf-menu-toggle');
	var sysDarkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

	function getSysDark() {
		return !!(sysDarkQuery && sysDarkQuery.matches);
	}

	function normalizeMode(m) {
		return (m === 'light' || m === 'dark') ? m : 'auto';
	}

	var curMode = 'auto';
	try {
		curMode = normalizeMode(localStorage.getItem('maofan-mode'));
	} catch (e) {}

	function applyMode(mode) {
		curMode = normalizeMode(mode);
		var isDark = curMode === 'dark' ? true : (curMode === 'light' ? false : getSysDark());
		root.setAttribute('data-darkmode', String(isDark));
		root.setAttribute('data-theme-mode', curMode);
		if (!modeWrap)
			return;
		var lightBtn = modeWrap.querySelector('[data-mode="light"]');
		var darkBtn = modeWrap.querySelector('[data-mode="dark"]');
		if (lightBtn && darkBtn) {
			lightBtn.classList.toggle('is-active', !isDark);
			darkBtn.classList.toggle('is-active', isDark);
			lightBtn.setAttribute('aria-pressed', String(!isDark));
			darkBtn.setAttribute('aria-pressed', String(isDark));
		}
		var sysIsDark = getSysDark();
		if (curMode === 'auto') {
			modeWrap.title = (isDark ? '深色模式' : '浅色模式') + '（跟随系统）';
		} else {
			modeWrap.title = (isDark ? '深色模式' : '浅色模式') + '（手动，点' + (sysIsDark ? '深色' : '浅色') + '恢复跟随系统）';
		}
	}

	applyMode(curMode);

	if (sysDarkQuery) {
		var onSysChange = function() {
			if (curMode === 'auto')
				applyMode('auto');
		};
		if (sysDarkQuery.addEventListener)
			sysDarkQuery.addEventListener('change', onSysChange);
		else if (sysDarkQuery.addListener)
			sysDarkQuery.addListener(onSysChange);
	}

	function isTopNav() {
		return root.getAttribute('data-nav') === 'top' && window.innerWidth > 800;
	}

	function isCollapsed() {
		return !isTopNav() && root.getAttribute('data-sidebar') === 'collapsed';
	}

	function applySidebar(collapsed) {
		if (collapsed) {
			root.setAttribute('data-sidebar', 'collapsed');
			if (nav) {
				Array.from(nav.querySelectorAll('.dropdown-menu')).forEach(function(ul) {
					ul.style.height = '';
					ul.style.transition = '';
				});
			}
		} else {
			root.removeAttribute('data-sidebar');
		}
		if (collapseBtn) {
			collapseBtn.setAttribute('aria-expanded', String(!collapsed));
			collapseBtn.title = collapsed ? '展开侧边栏' : '折叠侧边栏';
			collapseBtn.setAttribute('aria-label', collapseBtn.title);
		}
	}

	var initCollapsed = false;
	try {
		initCollapsed = localStorage.getItem('maofan-sidebar') === 'collapsed';
	} catch (e) {}
	applySidebar(initCollapsed);

	if (collapseBtn) {
		collapseBtn.addEventListener('click', function() {
			var next = !isCollapsed();
			applySidebar(next);
			try {
				localStorage.setItem('maofan-sidebar', next ? 'collapsed' : 'expanded');
			} catch (e) {}
		});
	}

	if (settingsTrigger) {
		settingsTrigger.addEventListener('click', function() {
			var ev;
			try {
				ev = new CustomEvent('maofan-open-settings', { cancelable: true });
			} catch (e) {
				ev = document.createEvent('Event');
				ev.initEvent('maofan-open-settings', true, true);
			}
			var handled = !window.dispatchEvent(ev);
			if (!handled) {
				var homeUrl = settingsTrigger.getAttribute('data-home-url') || '/cgi-bin/luci/admin/dashboard';
				window.location.href = homeUrl + '#settings';
			}
		});
	}

	if (modeWrap) {
		modeWrap.addEventListener('click', function(ev) {
			var wantDark;
			if (isCollapsed() && window.innerWidth > 800) {
				wantDark = root.getAttribute('data-darkmode') !== 'true';
			} else {
				var btn = ev.target.closest('[data-mode]');
				wantDark = btn
					? btn.getAttribute('data-mode') === 'dark'
					: root.getAttribute('data-darkmode') !== 'true';
			}
			// Smart auto-follow: choosing the opposite of system overrides manually;
			// switching back to match the system automatically restores system-following.
			var sysIsDark = getSysDark();
			var nextMode = (wantDark === sysIsDark) ? 'auto' : (wantDark ? 'dark' : 'light');
			applyMode(nextMode);
			try {
				if (nextMode === 'auto')
					localStorage.removeItem('maofan-mode');
				else
					localStorage.setItem('maofan-mode', nextMode);
			} catch (e) {}
		});
	}

	var scrollLockCount = 0;

	function applyScrollLock(locked) {
		if (locked) {
			var sbw = Math.max(0, window.innerWidth - root.clientWidth);
			root.style.setProperty('--mf-scrollbar-comp', sbw + 'px');
			root.classList.add('mf-scroll-lock');
		} else {
			root.classList.remove('mf-scroll-lock');
			root.style.removeProperty('--mf-scrollbar-comp');
		}
	}

	function syncScrollLock() {
		var luciModal = document.body && document.body.classList.contains('modal-overlay-active');
		var shouldLock = scrollLockCount > 0 || !!luciModal;
		var isLocked = root.classList.contains('mf-scroll-lock');
		if (shouldLock !== isLocked)
			applyScrollLock(shouldLock);
	}

	window.mfScrollLock = {
		lock: function() {
			scrollLockCount++;
			syncScrollLock();
		},
		unlock: function() {
			scrollLockCount = Math.max(0, scrollLockCount - 1);
			syncScrollLock();
		},
		sync: syncScrollLock
	};

	if (document.body && typeof MutationObserver === 'function') {
		new MutationObserver(syncScrollLock).observe(document.body, {
			attributes: true,
			attributeFilter: ['class']
		});
		syncScrollLock();
	}

	/* ============================================================================
	 * Shared LuCI Container Observer (#maincontent + dynamically created #modal_overlay)
	 * ============================================================================ */
	var luciContainerListeners = [];
	var luciContainerBodyObserved = false;

	function observeLuciContainers(attachFn) {
		var attached = [];
		function tryAttach(el) {
			if (!el || attached.indexOf(el) !== -1)
				return;
			attached.push(el);
			attachFn(el);
		}

		var mc = document.getElementById('maincontent');
		var mo = document.getElementById('modal_overlay');
		if (mc)
			tryAttach(mc);
		if (mo)
			tryAttach(mo);
		if (!mc && !mo && document.body)
			tryAttach(document.body);

		luciContainerListeners.push(tryAttach);
		if (!luciContainerBodyObserved && document.body && typeof MutationObserver === 'function') {
			luciContainerBodyObserved = true;
			new MutationObserver(function(mutations) {
				for (var i = 0; i < mutations.length; i++) {
					var added = mutations[i].addedNodes;
					if (!added || !added.length)
						continue;
					for (var j = 0; j < added.length; j++) {
						var n = added[j];
						if (n && n.nodeType === 1 && (n.id === 'modal_overlay' || n.id === 'maincontent')) {
							for (var k = 0; k < luciContainerListeners.length; k++)
								luciContainerListeners[k](n);
						}
					}
				}
			}).observe(document.body, { childList: true });
		}
	}

	/* ============================================================================
	 * Legacy LuCI Bitmap Icon Modernizer (Zero package conflict, Light/Dark aware)
	 * Replaces stock 21.02 /icons/*.png & /cbi/*.gif with crisp MaoFan vector SVGs
	 * ============================================================================ */
	var LUCI_SVG_NS = 'http://www.w3.org/2000/svg';

	function createSvgEl(tag, attrs) {
		var node = document.createElementNS(LUCI_SVG_NS, tag);
		if (attrs) {
			Object.keys(attrs).forEach(function(k) {
				node.setAttribute(k, String(attrs[k]));
			});
		}
		return node;
	}

	function buildSignalSvg(bars, tone) {
		var svg = createSvgEl('svg', {
			viewBox: '0 0 20 16',
			'aria-hidden': 'true',
			'class': 'mf-luci-svg mf-luci-sig tone-' + tone
		});
		var heights = [4, 7.5, 11, 14.5];
		heights.forEach(function(h, idx) {
			svg.appendChild(createSvgEl('rect', {
				x: (1 + idx * 4.9).toFixed(1),
				y: (15.2 - h).toFixed(1),
				width: '3.4',
				height: h.toFixed(1),
				rx: '1.1',
				'class': idx < bars ? 'is-on' : 'is-off'
			}));
		});
		return svg;
	}

	function buildLineSvg(spec) {
		var cls = 'mf-luci-svg tone-' + (spec.tone || 'muted');
		if (spec.spin)
			cls += ' mf-luci-spin';
		var svg = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': cls
		});
		if (spec.circles) {
			spec.circles.forEach(function(c) {
				svg.appendChild(createSvgEl('circle', c));
			});
		}
		if (spec.paths) {
			spec.paths.forEach(function(d) {
				svg.appendChild(createSvgEl('path', { d: d }));
			});
		}
		return svg;
	}

	function resolveLegacyIcon(src, img) {
		if (!src)
			return null;
		var m = String(src).match(/(?:^|\/)(icons|cbi)\/([^/?#]+)\.(png|gif|svg)(?:[?#].*)?$/i);
		if (!m)
			return null;
		var dir = m[1].toLowerCase();
		var raw = m[2].toLowerCase();

		if (dir === 'icons') {
			if (raw === 'signal-75-100')
				return { kind: 'signal', bars: 4, tone: 'ok', badge: 'signal' };
			if (raw === 'signal-50-75')
				return { kind: 'signal', bars: 3, tone: 'ok', badge: 'signal' };
			if (raw === 'signal-25-50')
				return { kind: 'signal', bars: 2, tone: 'warn', badge: 'signal' };
			if (raw === 'signal-0-25')
				return { kind: 'signal', bars: 1, tone: 'danger', badge: 'signal' };
			if (raw === 'signal-0')
				return { kind: 'signal', bars: 0, tone: 'danger', badge: 'signal' };
			if (raw === 'signal-none')
				return { kind: 'signal', bars: 0, tone: 'muted', badge: 'signal' };

			var disabled = /(?:_disabled|_down)$/.test(raw);
			var big = /_big(?:_disabled|_down)?$/.test(raw);
			var base = raw.replace(/(?:_disabled|_down|_up)$/, '').replace(/_big$/, '');

			if (base === 'wifi') {
				return {
					kind: 'line',
					badge: 'wifi',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: disabled
						? ['M2.5 8.8a14.5 14.5 0 0 1 19 0', 'M6 12.6a9.5 9.5 0 0 1 12 0', 'M9.5 16.3a4.8 4.8 0 0 1 5 0', 'M3 3l18 18']
						: ['M2.5 8.8a14.5 14.5 0 0 1 19 0', 'M6 12.6a9.5 9.5 0 0 1 12 0', 'M9.5 16.3a4.8 4.8 0 0 1 5 0'],
					circles: [{ cx: 12, cy: 19.6, r: 1.25, fill: 'currentColor', stroke: 'none' }]
				};
			}
			if (base === 'ethernet' || base === 'port') {
				var isPortUp = raw === 'port_up' || raw === 'ethernet_up';
				return {
					kind: 'line',
					badge: 'net',
					tone: isPortUp ? 'ok' : (disabled ? 'muted' : 'info'),
					disabled: disabled,
					large: big,
					paths: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10.5a1.5 1.5 0 0 1-1.5 1.5H15l-1 2.2h-4L9 17.5H5.5A1.5 1.5 0 0 1 4 16z', 'M8.5 4v4', 'M12 4v4', 'M15.5 4v4']
				};
			}
			if (base === 'switch_vlan') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M3 6.5A2 2 0 0 1 5 4.5h14a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M7 9.25h.01', 'M10.35 9.25h.01', 'M13.65 9.25h.01', 'M17 9.25h.01', 'M7.5 14v2.5a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2V14', 'M12 18.5V21']
				};
			}
			if (base === 'bridge' || base === 'bond' || base === 'bonding' || base === 'batadv') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M9 3h6v5H9z', 'M3 16h6v5H3z', 'M15 16h6v5h-6z', 'M12 8v4', 'M6 16v-4h12v4']
				};
			}
			if (base === 'vlan' || base === '8021q' || base === '8021ad' || base === 'macvlan' || base === 'ipvlan' || base === 'veth' || base === 'vrf') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 3L3 8l9 5 9-5-9-5z', 'M3 12.5l9 5 9-5', 'M3 17l9 5 9-5']
				};
			}
			if (base === 'switch') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M7 12h.01', 'M10.5 12h.01', 'M14 12h.01', 'M17.5 12h.01']
				};
			}
			if (base === 'tunnel' || base === 'wireguard' || base === 'wg' || base === 'openvpn' || base === 'gre' || base === 'gretap' || base === 'ipip' || base === 'sit' || base === '6in4' || base === '6to4' || base === '6rd' || base === 'dslite' || base === 'l2tp' || base === 'pptp' || base === 'xfrm' || base === 'ipsec' || base === 'vxlan' || base === 'tun' || base === 'tap' || base === 'zerotier' || base === 'tailscale') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z', 'M9 12l2 2 4-4']
				};
			}
			if (base === 'alias' || base === 'loopback' || base === 'lo' || base === 'dummy') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M10 13a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11 5.6', 'M14 11a4.5 4.5 0 0 0-6.4 0L5 13.6a4.5 4.5 0 0 0 6.4 6.4L13 18.4']
				};
			}
			if (base === 'cellular' || base === 'mobile' || base === 'modem' || base === 'wwan' || base === 'qmi' || base === 'ncm' || base === 'mbim' || base === '3g' || base === '4g' || base === '5g' || base === 'lte' || base === 'usb') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M12 12v9', 'M8 21h8', 'M8.5 8.5a5 5 0 0 0 0 7', 'M15.5 8.5a5 5 0 0 1 0 7', 'M5.5 5.5a9.5 9.5 0 0 0 0 13', 'M18.5 5.5a9.5 9.5 0 0 1 0 13'],
					circles: [{ cx: 12, cy: 11, r: 1.4, fill: 'currentColor', stroke: 'none' }]
				};
			}
			if (base === 'ppp' || base === 'pppoe' || base === 'dhcp' || base === 'dhcpv6' || base === 'static' || base === 'wan' || base === 'lan' || base === 'unknown') {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : (base === 'unknown' ? 'muted' : 'info'),
					disabled: disabled,
					large: big,
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M3 12h18', 'M12 3a13.5 13.5 0 0 1 0 18', 'M12 3a13.5 13.5 0 0 0 0 18']
				};
			}
			if (raw === 'loading' || raw === 'spinner') {
				return {
					kind: 'line',
					tone: 'info',
					spin: true,
					circles: [{ cx: 12, cy: 12, r: 9, opacity: '0.24' }],
					paths: ['M12 3a9 9 0 0 1 9 9']
				};
			}
			if (raw === 'help') {
				return {
					kind: 'line',
					tone: 'muted',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6', 'M12 17.5h.01']
				};
			}
			if (raw === 'info') {
				return {
					kind: 'line',
					tone: 'info',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M12 16v-4', 'M12 8h.01']
				};
			}
			if (raw === 'warning') {
				return {
					kind: 'line',
					tone: 'warn',
					paths: ['M12 3L2.5 19.5h19L12 3z', 'M12 9.5v4.5', 'M12 17h.01']
				};
			}
			if (raw === 'error') {
				return {
					kind: 'line',
					tone: 'danger',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M15 9l-6 6', 'M9 9l6 6']
				};
			}
			if (raw === 'ok' || raw === 'check') {
				return {
					kind: 'line',
					tone: 'ok',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M8.5 12.5l2.3 2.3 4.7-5']
				};
			}
			if (img && img.closest && img.closest('.ifacebadge, .ifacebox-body')) {
				return {
					kind: 'line',
					badge: 'net',
					tone: disabled ? 'muted' : 'info',
					disabled: disabled,
					large: big,
					paths: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10.5a1.5 1.5 0 0 1-1.5 1.5H15l-1 2.2h-4L9 17.5H5.5A1.5 1.5 0 0 1 4 16z', 'M8.5 4v4', 'M12 4v4', 'M15.5 4v4']
				};
			}
		}

		if (dir === 'cbi') {
			if (raw === 'help') {
				return {
					kind: 'line',
					tone: 'muted',
					circles: [{ cx: 12, cy: 12, r: 9 }],
					paths: ['M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.1-2.5 3.6', 'M12 17.5h.01']
				};
			}
			if (raw === 'add' || raw === 'fieldadd')
				return { kind: 'line', tone: 'info', paths: ['M12 5v14', 'M5 12h14'] };
			if (raw === 'remove' || raw === 'delete')
				return { kind: 'line', tone: 'danger', paths: ['M6 6l12 12', 'M18 6L6 18'] };
			if (raw === 'edit')
				return { kind: 'line', tone: 'info', paths: ['M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z', 'M13.5 6.5l4 4'] };
			if (raw === 'up')
				return { kind: 'line', tone: 'muted', paths: ['M12 19V5', 'M6 11l6-6 6 6'] };
			if (raw === 'down')
				return { kind: 'line', tone: 'muted', paths: ['M12 5v14', 'M6 13l6 6 6-6'] };
			if (raw === 'reload' || raw === 'reset')
				return { kind: 'line', tone: 'info', paths: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 3v6h-6'] };
			if (raw === 'apply' || raw === 'save')
				return { kind: 'line', tone: 'ok', paths: ['M5 13l4 4L19 7'] };
			if (raw === 'find')
				return { kind: 'line', tone: 'info', paths: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4.2-4.2'] };
			if (raw === 'download')
				return { kind: 'line', tone: 'info', paths: ['M12 3v12', 'M7 10l5 5 5-5', 'M5 20h14'] };
			if (raw === 'upload')
				return { kind: 'line', tone: 'info', paths: ['M12 16V4', 'M7 9l5-5 5 5', 'M5 20h14'] };
			if (raw === 'link')
				return { kind: 'line', tone: 'info', paths: ['M10 13a4.5 4.5 0 0 0 6.4 0l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4L11 5.6', 'M14 11a4.5 4.5 0 0 0-6.4 0L5 13.6a4.5 4.5 0 0 0 6.4 6.4L13 18.4'] };
			if (raw === 'arrow')
				return { kind: 'line', tone: 'muted', paths: ['M5 12h14', 'M13 6l6 6-6 6'] };
			if (raw === 'folder')
				return { kind: 'line', tone: 'info', paths: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'] };
			if (raw === 'file')
				return { kind: 'line', tone: 'muted', paths: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'] };
			if (raw === 'key')
				return { kind: 'line', tone: 'warn', circles: [{ cx: 8, cy: 15, r: 4 }], paths: ['M11 12l9-9', 'M17 6l2.5 2.5', 'M14.5 8.5l2 2'] };
			if (raw === 'user')
				return { kind: 'line', tone: 'muted', circles: [{ cx: 12, cy: 8, r: 4 }], paths: ['M4.5 20a7.5 7.5 0 0 1 15 0'] };
			if (raw === 'network')
				return { kind: 'line', tone: 'info', circles: [{ cx: 12, cy: 12, r: 9 }], paths: ['M3 12h18', 'M12 3a13.5 13.5 0 0 1 0 18', 'M12 3a13.5 13.5 0 0 0 0 18'] };
		}

		return null;
	}

	function upgradeLegacyImg(img) {
		if (!img || img.tagName !== 'IMG')
			return;
		var src = img.getAttribute('src') || '';
		var spec = resolveLegacyIcon(src, img);
		var existing = img._mfIconNode;

		if (!spec) {
			if (existing && existing.parentNode)
				existing.parentNode.removeChild(existing);
			img._mfIconNode = null;
			img.classList.remove('mf-legacy-icon-hidden');
			delete img.dataset.mfIconSrc;
			return;
		}

		if (img.dataset.mfIconSrc === src && existing && existing.parentNode === img.parentNode)
			return;

		var wrap = existing && existing.parentNode === img.parentNode ? existing : document.createElement('span');
		var wrapCls = 'mf-luci-ico tone-' + (spec.tone || 'muted');
		if (spec.large)
			wrapCls += ' is-lg';
		if (spec.kind === 'signal')
			wrapCls += ' is-sig';
		wrap.className = wrapCls;
		var tip = img.getAttribute('title') || img.getAttribute('alt') || '';
		if (tip)
			wrap.setAttribute('title', tip);
		else
			wrap.removeAttribute('title');

		var svg = spec.kind === 'signal' ? buildSignalSvg(spec.bars, spec.tone) : buildLineSvg(spec);
		wrap.textContent = '';
		wrap.appendChild(svg);

		img.classList.add('mf-legacy-icon-hidden');
		img.dataset.mfIconSrc = src;
		img._mfIconNode = wrap;

		if (wrap.parentNode !== img.parentNode && img.parentNode)
			img.parentNode.insertBefore(wrap, img.nextSibling);

		var badge = img.closest('.ifacebadge');
		if (badge) {
			if (spec.badge)
				badge.setAttribute('data-mf-badge', spec.badge);
			if (spec.tone)
				badge.setAttribute('data-mf-tone', spec.tone);
			if (spec.disabled)
				badge.setAttribute('data-mf-disabled', 'true');
			else
				badge.removeAttribute('data-mf-disabled');
		}
	}

	function upgradeLegacyIconsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'IMG') {
			upgradeLegacyImg(container);
			return;
		}
		var imgs = container.querySelectorAll('img[src*="icons/"], img[src*="cbi/"]');
		for (var i = 0; i < imgs.length; i++)
			upgradeLegacyImg(imgs[i]);
	}

	function initLegacyIconModernizer() {
		observeLuciContainers(function(target) {
			upgradeLegacyIconsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.type === 'attributes' && mut.target && mut.target.tagName === 'IMG') {
							upgradeLegacyImg(mut.target);
						} else if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-luci-ico'))
									upgradeLegacyIconsIn(n);
							}
						}
					}
				}).observe(target, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: ['src']
				});
			}
		});
	}

	initLegacyIconModernizer();

	/* ============================================================================
	 * Firewall Zone Badges, Forwarding Arrows & Sortable Drag-Handle Modernizer
	 * Harmonizes inline legacy zone colors (#90f090/#f09090/etc.) in Light & Dark
	 * ============================================================================ */
	function parseZoneRgb(el) {
		if (!el || !el.style)
			return null;
		var varVal = el.style.getPropertyValue('--zone-color-rgb');
		if (varVal) {
			var vm = varVal.match(/(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
			if (vm)
				return [Number(vm[1]), Number(vm[2]), Number(vm[3])];
		}
		var bg = el.style.backgroundColor || '';
		if (!bg) {
			var rawStyle = el.getAttribute('style') || '';
			var sm = rawStyle.match(/background(?:-color)?\s*:\s*([^;]+)/i);
			if (sm)
				bg = sm[1].trim();
		}
		if (!bg)
			return null;
		var rgbm = bg.match(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
		if (rgbm)
			return [Number(rgbm[1]), Number(rgbm[2]), Number(rgbm[3])];
		var hexm = bg.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
		if (hexm) {
			var h = hexm[1];
			if (h.length === 3)
				return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
			return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
		}
		return null;
	}

	function harmonizeZoneElement(el) {
		if (!el || el.nodeType !== 1)
			return;
		if (el.classList.contains('zonebadge-empty')) {
			el.setAttribute('data-mf-zone', 'muted');
			return;
		}
		var rgb = parseZoneRgb(el);
		if (!rgb)
			return;
		var r = rgb[0];
		var g = rgb[1];
		var b = rgb[2];
		var spread = Math.max(r, g, b) - Math.min(r, g, b);
		var tone = 'custom';
		if (spread <= 18) {
			tone = 'muted';
		} else if (g >= r + 35 && g >= b + 35) {
			tone = 'ok';
		} else if (r >= g + 35 && r >= b + 35) {
			tone = 'danger';
		}
		el.setAttribute('data-mf-zone', tone);
		if (tone === 'custom') {
			el.style.setProperty('--mf-zone-rgb', r + ', ' + g + ', ' + b);
			// Deepen pastel custom RGB slightly for crisp readable foreground text in light mode
			var fgR = Math.max(20, Math.round(r * 0.56));
			var fgG = Math.max(20, Math.round(g * 0.56));
			var fgB = Math.max(20, Math.round(b * 0.56));
			el.style.setProperty('--mf-zone-fg-rgb', fgR + ', ' + fgG + ', ' + fgB);
		}
	}

	function upgradeZoneArrow(span) {
		if (!span || span.nodeType !== 1 || span.dataset.mfArrow)
			return;
		var txt = (span.textContent || '').trim();
		if (txt !== '⇒' && txt !== '=>' && txt !== '→' && txt !== '->')
			return;
		span.dataset.mfArrow = '1';
		span.classList.add('mf-zone-arrow');
		span.setAttribute('aria-label', '转发至');
		var svg = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': 'mf-zone-arrow-svg'
		});
		svg.appendChild(createSvgEl('path', { d: 'M5 12h14' }));
		svg.appendChild(createSvgEl('path', { d: 'M13 6l6 6-6 6' }));
		span.textContent = '';
		span.appendChild(svg);
	}

	function upgradeDragHandle(handle) {
		if (!handle || handle.nodeType !== 1 || handle.dataset.mfGrip)
			return;
		handle.dataset.mfGrip = '1';
		handle.classList.add('mf-drag-handle');
		if (!handle.getAttribute('title'))
			handle.setAttribute('title', '拖拽排序');
		var svg = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': 'mf-grip-svg'
		});
		[
			{ cx: 9, cy: 6, r: 1.45 },
			{ cx: 15, cy: 6, r: 1.45 },
			{ cx: 9, cy: 12, r: 1.45 },
			{ cx: 15, cy: 12, r: 1.45 },
			{ cx: 9, cy: 18, r: 1.45 },
			{ cx: 15, cy: 18, r: 1.45 }
		].forEach(function(c) {
			svg.appendChild(createSvgEl('circle', {
				cx: c.cx,
				cy: c.cy,
				r: c.r,
				fill: 'currentColor',
				stroke: 'none'
			}));
		});
		handle.textContent = '';
		handle.appendChild(svg);
	}

	function enhanceFirewallUiIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.classList && (container.classList.contains('zonebadge') || container.classList.contains('ifacebox-head')))
			harmonizeZoneElement(container);
		if (container.classList && container.classList.contains('drag-handle'))
			upgradeDragHandle(container);

		var zones = container.querySelectorAll('.zonebadge, .ifacebox-head[style]');
		for (var i = 0; i < zones.length; i++)
			harmonizeZoneElement(zones[i]);

		var arrows = container.querySelectorAll('.zone-forwards > span');
		for (var j = 0; j < arrows.length; j++)
			upgradeZoneArrow(arrows[j]);

		var handles = container.querySelectorAll('.drag-handle');
		for (var k = 0; k < handles.length; k++)
			upgradeDragHandle(handles[k]);
	}

	function initFirewallUiEnhancer() {
		observeLuciContainers(function(target) {
			enhanceFirewallUiIn(target);
			if (typeof MutationObserver === 'function') {
				var pending = false;
				new MutationObserver(function() {
					if (pending)
						return;
					pending = true;
					requestAnimationFrame(function() {
						pending = false;
						enhanceFirewallUiIn(target);
					});
				}).observe(target, { childList: true, subtree: true });
			}
		});
	}

	initFirewallUiEnhancer();

	/* ============================================================================
	 * Unified Custom Select Component (window.mfSelect) + Native LuCI <select> Upgrader
	 * Replaces ugly OS-native select popups with MaoFan portal dropdown everywhere
	 * ============================================================================ */
	var activeSelect = null;
	var selectGlobalsBound = false;

	function closeActiveSelect(restoreFocus) {
		if (activeSelect)
			activeSelect.close(!!restoreFocus);
	}

	function bindSelectGlobals() {
		if (selectGlobalsBound)
			return;
		selectGlobalsBound = true;

		document.addEventListener('mousedown', function(ev) {
			if (!activeSelect)
				return;
			if (activeSelect.el.contains(ev.target) || (activeSelect.menu && activeSelect.menu.contains(ev.target)))
				return;
			activeSelect.close(false);
		}, true);

		document.addEventListener('keydown', function(ev) {
			if (!activeSelect)
				return;
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.close(true);
			} else if (ev.key === 'ArrowDown') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.move(1);
			} else if (ev.key === 'ArrowUp') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.move(-1);
			} else if (ev.key === 'Home') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.moveEdge(true);
			} else if (ev.key === 'End') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.moveEdge(false);
			} else if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.commitActive();
			} else if (ev.key === 'Tab') {
				activeSelect.close(false);
			}
		}, true);

		window.addEventListener('resize', function() {
			if (activeSelect)
				activeSelect.reposition();
		});

		window.addEventListener('scroll', function(ev) {
			if (!activeSelect)
				return;
			if (activeSelect.menu && (ev.target === activeSelect.menu || activeSelect.menu.contains(ev.target)))
				return;
			activeSelect.close(false);
		}, true);
	}

	function normalizeSelectOptions(list) {
		var out = [];
		(list || []).forEach(function(item) {
			if (Array.isArray(item)) {
				out.push({
					value: item[0] == null ? '' : String(item[0]),
					label: item[1] == null ? String(item[0] || '') : String(item[1]),
					disabled: !!item[2],
					group: item[3] ? String(item[3]) : ''
				});
			} else if (item && typeof item === 'object') {
				out.push({
					value: item.value == null ? '' : String(item.value),
					label: item.label == null ? String(item.value || '') : String(item.label),
					disabled: !!item.disabled,
					group: item.group ? String(item.group) : ''
				});
			}
		});
		return out;
	}

	function createSelectInstance(opts) {
		opts = opts || {};
		bindSelectGlobals();

		var options = normalizeSelectOptions(opts.options);
		var currentValue = '';
		var isOpen = false;
		var isDisabled = !!opts.disabled;
		var placeholder = opts.placeholder || '请选择';
		var activeIdx = -1;
		var closeTimer = null;
		var optButtons = [];

		var wrap = document.createElement('div');
		wrap.className = 'mf-select' + (opts.className ? (' ' + opts.className) : '');

		var trigger = document.createElement('button');
		trigger.type = 'button';
		trigger.className = 'mf-select-trigger';
		trigger.setAttribute('role', 'combobox');
		trigger.setAttribute('aria-haspopup', 'listbox');
		trigger.setAttribute('aria-expanded', 'false');
		if (opts.ariaLabel)
			trigger.setAttribute('aria-label', opts.ariaLabel);

		var valSpan = document.createElement('span');
		valSpan.className = 'mf-select-value';

		var chev = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': 'mf-select-chevron'
		});
		chev.appendChild(createSvgEl('path', { d: 'M6 9l6 6 6-6' }));

		trigger.appendChild(valSpan);
		trigger.appendChild(chev);
		wrap.appendChild(trigger);

		var menu = document.createElement('div');
		menu.className = 'mf-select-menu';
		menu.setAttribute('role', 'listbox');

		function findIndexByValue(val) {
			for (var i = 0; i < options.length; i++) {
				if (options[i].value === val)
					return i;
			}
			return -1;
		}

		function updateTriggerView() {
			var idx = findIndexByValue(currentValue);
			if (idx !== -1) {
				valSpan.textContent = options[idx].label;
				valSpan.classList.remove('is-placeholder');
				trigger.title = options[idx].label;
			} else {
				valSpan.textContent = placeholder;
				valSpan.classList.add('is-placeholder');
				trigger.title = '';
			}
			trigger.disabled = isDisabled;
			wrap.classList.toggle('is-disabled', isDisabled);
		}

		function setActiveIndex(idx, scroll) {
			activeIdx = idx;
			for (var i = 0; i < optButtons.length; i++) {
				var btn = optButtons[i];
				var on = Number(btn.dataset.idx) === idx;
				btn.classList.toggle('is-active', on);
				if (on && scroll) {
					try { btn.scrollIntoView({ block: 'nearest' }); } catch (e) {}
				}
			}
		}

		function renderMenuItems() {
			menu.textContent = '';
			optButtons = [];
			var lastGroup = '';
			for (var i = 0; i < options.length; i++) {
				var opt = options[i];
				if (opt.group && opt.group !== lastGroup) {
					var gEl = document.createElement('div');
					gEl.className = 'mf-select-group';
					gEl.textContent = opt.group;
					menu.appendChild(gEl);
					lastGroup = opt.group;
				}
				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'mf-select-opt';
				btn.setAttribute('role', 'option');
				btn.dataset.idx = String(i);
				var selected = opt.value === currentValue;
				btn.setAttribute('aria-selected', String(selected));
				if (selected)
					btn.classList.add('is-selected');
				if (opt.disabled) {
					btn.disabled = true;
					btn.classList.add('is-disabled');
				}

				var lbl = document.createElement('span');
				lbl.className = 'mf-select-opt-label';
				lbl.textContent = opt.label;
				btn.appendChild(lbl);

				var chk = createSvgEl('svg', {
					viewBox: '0 0 24 24',
					'aria-hidden': 'true',
					'class': 'mf-select-check'
				});
				chk.appendChild(createSvgEl('path', { d: 'M5 13l4 4L19 7' }));
				btn.appendChild(chk);

				(function(index, item) {
					btn.addEventListener('mouseenter', function() {
						if (!item.disabled)
							setActiveIndex(index, false);
					});
					btn.addEventListener('click', function(ev) {
						ev.preventDefault();
						ev.stopPropagation();
						if (item.disabled)
							return;
						selectByIndex(index);
					});
				})(i, opt);

				menu.appendChild(btn);
				optButtons.push(btn);
			}
		}

		function positionMenu() {
			if (!isOpen)
				return;
			var rect = trigger.getBoundingClientRect();
			if (rect.width === 0 && rect.height === 0) {
				close(false);
				return;
			}
			var vw = window.innerWidth;
			var vh = window.innerHeight;
			var gap = 6;
			var pad = 10;
			var minW = Math.max(rect.width, 140);
			var maxW = Math.min(vw - pad * 2, Math.max(rect.width, 420));

			menu.style.minWidth = minW + 'px';
			menu.style.maxWidth = maxW + 'px';
			menu.style.maxHeight = '280px';
			menu.style.top = '0px';
			menu.style.left = '0px';

			var mRect = menu.getBoundingClientRect();
			var menuW = Math.min(Math.max(mRect.width, minW), maxW);
			var spaceBelow = vh - rect.bottom - gap - pad;
			var spaceAbove = rect.top - gap - pad;
			var flipUp = spaceBelow < Math.min(mRect.height, 180) && spaceAbove > spaceBelow;
			var availH = Math.max(96, Math.min(280, flipUp ? spaceAbove : spaceBelow));

			menu.style.maxHeight = availH + 'px';
			var finalH = Math.min(mRect.height, availH);
			var top = flipUp
				? Math.max(pad, rect.top - finalH - gap)
				: Math.min(vh - finalH - pad, rect.bottom + gap);
			var left = Math.min(Math.max(pad, rect.left), Math.max(pad, vw - menuW - pad));

			menu.classList.toggle('is-up', flipUp);
			menu.style.top = Math.round(top) + 'px';
			menu.style.left = Math.round(left) + 'px';
		}

		function selectByIndex(idx) {
			if (idx < 0 || idx >= options.length || options[idx].disabled)
				return;
			var nextVal = options[idx].value;
			var changed = nextVal !== currentValue;
			currentValue = nextVal;
			updateTriggerView();
			close(true);
			if (changed) {
				if (typeof opts.onChange === 'function')
					opts.onChange(currentValue, options[idx]);
				if (typeof ctrl.onchange === 'function')
					ctrl.onchange({ target: ctrl, value: currentValue });
			}
		}

		function move(delta) {
			if (!options.length)
				return;
			var start = activeIdx;
			if (start < 0)
				start = delta > 0 ? -1 : options.length;
			for (var step = 0; step < options.length; step++) {
				var next = (start + delta * (step + 1) + options.length * 2) % options.length;
				if (!options[next].disabled) {
					setActiveIndex(next, true);
					return;
				}
			}
		}

		function moveEdge(first) {
			if (!options.length)
				return;
			var idx = first ? 0 : options.length - 1;
			var step = first ? 1 : -1;
			while (idx >= 0 && idx < options.length) {
				if (!options[idx].disabled) {
					setActiveIndex(idx, true);
					return;
				}
				idx += step;
			}
		}

		function commitActive() {
			if (activeIdx >= 0 && activeIdx < options.length && !options[activeIdx].disabled)
				selectByIndex(activeIdx);
			else
				close(true);
		}

		function open() {
			if (isDisabled || isOpen || !options.length)
				return;
			if (activeSelect && activeSelect !== ctrl)
				activeSelect.close(false);
			if (closeTimer) {
				clearTimeout(closeTimer);
				closeTimer = null;
			}
			isOpen = true;
			activeSelect = ctrl;
			renderMenuItems();
			if (!menu.parentNode)
				document.body.appendChild(menu);
			positionMenu();
			var selIdx = findIndexByValue(currentValue);
			if (selIdx !== -1 && !options[selIdx].disabled) {
				setActiveIndex(selIdx, true);
			} else {
				moveEdge(true);
			}
			wrap.classList.add('is-open');
			trigger.setAttribute('aria-expanded', 'true');
			requestAnimationFrame(function() {
				if (isOpen)
					menu.classList.add('is-open');
			});
		}

		function close(restoreFocus) {
			if (!isOpen)
				return;
			isOpen = false;
			if (activeSelect === ctrl)
				activeSelect = null;
			wrap.classList.remove('is-open');
			menu.classList.remove('is-open');
			trigger.setAttribute('aria-expanded', 'false');
			if (closeTimer)
				clearTimeout(closeTimer);
			closeTimer = setTimeout(function() {
				closeTimer = null;
				if (!isOpen && menu.parentNode)
					menu.parentNode.removeChild(menu);
			}, 160);
			if (restoreFocus) {
				try { trigger.focus({ preventScroll: true }); } catch (e) { trigger.focus(); }
			}
		}

		function setValue(val) {
			var s = val == null ? '' : String(val);
			if (findIndexByValue(s) !== -1)
				currentValue = s;
			else
				currentValue = '';
			updateTriggerView();
			if (isOpen)
				renderMenuItems();
		}

		function setOptions(list, nextVal) {
			options = normalizeSelectOptions(list);
			if (arguments.length >= 2) {
				setValue(nextVal);
			} else if (findIndexByValue(currentValue) === -1) {
				currentValue = options.length ? options[0].value : '';
				updateTriggerView();
			} else {
				updateTriggerView();
			}
			if (isOpen) {
				renderMenuItems();
				positionMenu();
			}
		}

		function setDisabled(flag) {
			isDisabled = !!flag;
			if (isDisabled && isOpen)
				close(false);
			updateTriggerView();
		}

		trigger.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (isOpen)
				close(false);
			else
				open();
		});

		trigger.addEventListener('keydown', function(ev) {
			if (isOpen)
				return;
			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				open();
			}
		});

		var ctrl = {
			el: wrap,
			trigger: trigger,
			menu: menu,
			onchange: null,
			open: open,
			close: close,
			reposition: positionMenu,
			move: move,
			moveEdge: moveEdge,
			commitActive: commitActive,
			getValue: function() { return currentValue; },
			setValue: setValue,
			setOptions: setOptions,
			setDisabled: setDisabled,
			destroy: function() {
				close(false);
				if (menu.parentNode)
					menu.parentNode.removeChild(menu);
			}
		};

		Object.defineProperty(ctrl, 'value', {
			get: function() { return currentValue; },
			set: function(v) { setValue(v); }
		});
		Object.defineProperty(ctrl, 'disabled', {
			get: function() { return isDisabled; },
			set: function(v) { setDisabled(v); }
		});

		if (opts.value != null)
			setValue(opts.value);
		else if (options.length)
			setValue(options[0].value);
		else
			updateTriggerView();

		return ctrl;
	}

	var nativeValDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
	var nativeIdxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

	function readNativeSelectOptions(sel) {
		var list = [];
		Array.from(sel.children).forEach(function(child) {
			if (child.tagName === 'OPTGROUP') {
				var grp = child.label || '';
				Array.from(child.children).forEach(function(opt) {
					if (opt.tagName === 'OPTION') {
						list.push({
							value: opt.value,
							label: opt.textContent,
							disabled: !!(child.disabled || opt.disabled),
							group: grp
						});
					}
				});
			} else if (child.tagName === 'OPTION') {
				list.push({
					value: child.value,
					label: child.textContent,
					disabled: !!child.disabled,
					group: ''
				});
			}
		});
		return list;
	}

	function enhanceNativeSelect(sel) {
		if (!sel || sel.tagName !== 'SELECT')
			return;
		if (sel._mfSelectCtrl || sel.multiple || (sel.size && sel.size > 1) || sel.dataset.mfNative === 'true')
			return;
		if (!sel.parentNode)
			return;

		var syncingFromCustom = false;
		var host = sel.parentElement && sel.parentElement.classList.contains('cbi-select') ? sel.parentElement : null;

		var ctrl = createSelectInstance({
			options: readNativeSelectOptions(sel),
			value: sel.value,
			disabled: sel.disabled,
			ariaLabel: sel.getAttribute('aria-label') || sel.getAttribute('title') || '',
			className: 'mf-select-cbi',
			onChange: function(val) {
				syncingFromCustom = true;
				try {
					if (nativeValDesc && nativeValDesc.set)
						nativeValDesc.set.call(sel, val);
					else
						sel.value = val;
					sel.dispatchEvent(new Event('input', { bubbles: true }));
					sel.dispatchEvent(new Event('change', { bubbles: true }));
				} finally {
					syncingFromCustom = false;
				}
			}
		});

		sel._mfSelectCtrl = ctrl;
		sel.classList.add('mf-native-select-hidden');
		sel.tabIndex = -1;
		sel.setAttribute('aria-hidden', 'true');

		if (host) {
			host.classList.add('mf-select-host');
			host.appendChild(ctrl.el);
		} else {
			sel.parentNode.insertBefore(ctrl.el, sel.nextSibling);
		}

		function syncFromNative() {
			if (syncingFromCustom)
				return;
			var hidden = sel.hidden || sel.style.display === 'none' || sel.classList.contains('hidden');
			ctrl.el.style.display = hidden ? 'none' : '';
			ctrl.el.classList.toggle('is-invalid', sel.classList.contains('cbi-input-invalid'));
			ctrl.setDisabled(sel.disabled);
			var curVal = nativeValDesc && nativeValDesc.get ? nativeValDesc.get.call(sel) : sel.value;
			ctrl.setOptions(readNativeSelectOptions(sel), curVal);
		}

		if (nativeValDesc && nativeValDesc.get && nativeValDesc.set) {
			try {
				Object.defineProperty(sel, 'value', {
					configurable: true,
					get: function() { return nativeValDesc.get.call(this); },
					set: function(v) {
						nativeValDesc.set.call(this, v);
						if (!syncingFromCustom)
							ctrl.setValue(nativeValDesc.get.call(this));
					}
				});
			} catch (e) {}
		}

		if (nativeIdxDesc && nativeIdxDesc.get && nativeIdxDesc.set) {
			try {
				Object.defineProperty(sel, 'selectedIndex', {
					configurable: true,
					get: function() { return nativeIdxDesc.get.call(this); },
					set: function(v) {
						nativeIdxDesc.set.call(this, v);
						if (!syncingFromCustom)
							ctrl.setValue(nativeValDesc && nativeValDesc.get ? nativeValDesc.get.call(this) : this.value);
					}
				});
			} catch (e) {}
		}

		sel.addEventListener('change', syncFromNative);
		sel.addEventListener('focus', function() {
			if (ctrl.el.style.display !== 'none')
				ctrl.trigger.focus();
		});

		if (typeof MutationObserver === 'function') {
			var mo = new MutationObserver(syncFromNative);
			mo.observe(sel, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['disabled', 'class', 'style', 'hidden']
			});
			sel._mfSelectObserver = mo;
		}

		syncFromNative();
	}

	function enhanceNativeSelectsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'SELECT') {
			enhanceNativeSelect(container);
			return;
		}
		var list = container.querySelectorAll('select');
		for (var i = 0; i < list.length; i++)
			enhanceNativeSelect(list[i]);
	}

	window.mfSelect = {
		create: createSelectInstance,
		enhance: enhanceNativeSelect,
		closeAll: function() { closeActiveSelect(false); }
	};

	function initNativeSelectUpgrader() {
		observeLuciContainers(function(target) {
			enhanceNativeSelectsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-select') && !n.classList.contains('mf-select-menu'))
									enhanceNativeSelectsIn(n);
							}
						}
					}
				}).observe(target, { childList: true, subtree: true });
			}
		});
	}

	initNativeSelectUpgrader();

	/* ============================================================================
	 * Smooth Page Navigation Transitions (View Transitions + Fallback + Progress Bar)
	 * ============================================================================ */
	function initPageTransitions() {
		var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		var supportsVT = ('onpageswap' in window)
			&& window.CSS && typeof window.CSS.supports === 'function'
			&& window.CSS.supports('view-transition-name: mf-header');

		var progressWrap = null;
		var progressBar = null;
		var progressGuard = null;
		var navigating = false;

		function ensureProgress() {
			if (progressWrap)
				return;
			progressWrap = document.createElement('div');
			progressWrap.className = 'mf-page-progress';
			progressWrap.setAttribute('aria-hidden', 'true');
			progressBar = document.createElement('div');
			progressBar.className = 'mf-page-progress-bar';
			progressWrap.appendChild(progressBar);
			if (document.body)
				document.body.appendChild(progressWrap);
		}

		function startProgress() {
			ensureProgress();
			if (!progressWrap)
				return;
			if (progressGuard) {
				clearTimeout(progressGuard);
				progressGuard = null;
			}
			progressWrap.classList.remove('is-done');
			progressWrap.classList.remove('is-active');
			void progressWrap.offsetWidth;
			progressWrap.classList.add('is-active');
			progressGuard = setTimeout(resetProgress, 8000);
		}

		function resetProgress() {
			navigating = false;
			if (progressGuard) {
				clearTimeout(progressGuard);
				progressGuard = null;
			}
			root.classList.remove('mf-page-leaving');
			if (progressWrap) {
				progressWrap.classList.remove('is-active');
				progressWrap.classList.remove('is-done');
			}
		}

		// Clean enter animation on browsers without native Cross-Document View Transitions
		if (!supportsVT && !reduced) {
			root.classList.add('mf-page-entering');
			var mc = document.getElementById('maincontent');
			var enterDone = false;
			var clearEnter = function() {
				if (enterDone)
					return;
				enterDone = true;
				root.classList.remove('mf-page-entering');
			};
			if (mc)
				mc.addEventListener('animationend', clearEnter, { once: true });
			setTimeout(clearEnter, 320);
		}

		// Smooth reveal when LuCI async JS views (#view) replace initial .spinning loader
		var viewEl = document.getElementById('view');
		if (viewEl && !reduced && typeof MutationObserver === 'function') {
			var hasRealContent = function(node) {
				if (!node)
					return false;
				for (var i = 0; i < node.children.length; i++) {
					if (!node.children[i].classList.contains('spinning'))
						return true;
				}
				return false;
			};
			if (!hasRealContent(viewEl)) {
				var viewObserver = new MutationObserver(function() {
					if (!hasRealContent(viewEl))
						return;
					viewObserver.disconnect();
					viewEl.classList.add('mf-view-enter');
					var cleared = false;
					var clearViewAnim = function() {
						if (cleared)
							return;
						cleared = true;
						viewEl.classList.remove('mf-view-enter');
					};
					viewEl.addEventListener('animationend', clearViewAnim, { once: true });
					setTimeout(clearViewAnim, 320);
				});
				viewObserver.observe(viewEl, { childList: true });
			}
		}

		// Intercept standard same-origin link clicks for progress feedback & fallback exit animation
		document.addEventListener('click', function(ev) {
			if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)
				return;
			var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
			if (!a)
				return;
			var rawHref = a.getAttribute('href') || '';
			if (!rawHref || rawHref.charAt(0) === '#' || /^(?:javascript|mailto|tel):/i.test(rawHref))
				return;
			if (a.hasAttribute('download') || (a.target && a.target !== '_self'))
				return;
			var url;
			try {
				url = new URL(a.href, window.location.href);
			} catch (e) {
				return;
			}
			if (url.origin !== window.location.origin)
				return;
			if (url.pathname === window.location.pathname && url.search === window.location.search)
				return;
			if (/\.(?:bin|img|gz|tar|ipk|zip|tgz|conf|log)$/i.test(url.pathname))
				return;

			try {
				var navHdr = document.querySelector('body > header');
				if (navHdr && window.innerWidth > 800)
					sessionStorage.setItem('mf-sidebar-scroll', String(Math.round(navHdr.scrollTop)));
			} catch (e) {}

			closeActiveSelect(false);
			startProgress();

			if (supportsVT || reduced || navigating)
				return;

			navigating = true;
			ev.preventDefault();
			root.classList.add('mf-page-leaving');
			setTimeout(function() {
				window.location.href = url.href;
			}, 110);
		}, false);

		window.addEventListener('pageshow', resetProgress);
	}

	initPageTransitions();

	/* ============================================================================
	 * Lazy-load Chart.js + Realtime Graph Enhancer on LuCI Realtime Graph Pages
	 * Zero network overhead on non-chart pages
	 * ============================================================================ */
	function initRealtimeChartsLoader() {
		var loaded = false;

		function getMediaBase() {
			var scripts = document.getElementsByTagName('script');
			for (var i = scripts.length - 1; i >= 0; i--) {
				var s = scripts[i].getAttribute('src') || '';
				var m = s.match(/^(.*)\/theme\.js(?:[?#].*)?$/);
				if (m)
					return m[1];
			}
			return '/luci-static/maofan';
		}

		function loadScript(src, onload) {
			var el = document.createElement('script');
			el.src = src;
			el.async = false;
			if (onload)
				el.onload = onload;
			document.head.appendChild(el);
		}

		function triggerLoad() {
			if (loaded)
				return;
			loaded = true;
			var base = getMediaBase();
			var start = function() {
				loadScript(base + '/realtime-charts.js?v=1.3.0-5');
			};
			if (window.Chart)
				start();
			else
				loadScript(base + '/vendor/chart.umd.min.js?v=4.4.7', start);
		}

		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (/^admin-status-realtime/.test(page)) {
			triggerLoad();
			return;
		}

		var main = document.getElementById('maincontent');
		if (!main)
			return;

		var hasGraph = function() {
			return !!main.querySelector('svg polyline[id]');
		};
		if (hasGraph()) {
			triggerLoad();
			return;
		}
		if (typeof MutationObserver === 'function') {
			var obs = new MutationObserver(function() {
				if (hasGraph()) {
					obs.disconnect();
					triggerLoad();
				}
			});
			obs.observe(main, { childList: true, subtree: true });
		}
	}

	initRealtimeChartsLoader();

	/* ============================================================================
	 * Mobile Card-Table Annotator for Native LuCI Tables (Zero Horizontal Scroll)
	 * Auto-hydrates data-title, data-mf-table="cards|kv", and data-mf-span="full"
	 * Supports div.table, HTML table > tbody > tr, and JS E('table') direct table > tr
	 * ============================================================================ */
	function setAttrIfChanged(el, name, val) {
		if (el.getAttribute(name) !== val)
			el.setAttribute(name, val);
	}

	function removeAttrIfPresent(el, name) {
		if (el.hasAttribute(name))
			el.removeAttribute(name);
	}

	function isTableHeaderRow(row) {
		if (!row || !row.children || !row.children.length)
			return false;
		if (row.classList.contains('table-titles') || row.classList.contains('cbi-section-table-titles'))
			return true;
		var hasTh = false;
		for (var i = 0; i < row.children.length; i++) {
			var c = row.children[i];
			if (c.tagName === 'TH' || (c.classList && c.classList.contains('th'))) {
				hasTh = true;
			} else if (c.tagName === 'TD' || (c.classList && c.classList.contains('td'))) {
				return false;
			}
		}
		return hasTh;
	}

	function annotateLuciTable(tbl) {
		if (!tbl || tbl.nodeType !== 1)
			return;
		if (tbl.classList.contains('mf-table') || tbl.closest('.mf-dashboard'))
			return;
		if (tbl.classList.contains('mf-rt-stats')) {
			setAttrIfChanged(tbl, 'data-mf-table', 'rt-stats');
			return;
		}

		var isHtmlTable = tbl.tagName === 'TABLE';
		var allRows = isHtmlTable
			? Array.from(tbl.querySelectorAll(':scope > thead > tr, :scope > tbody > tr, :scope > tr'))
			: Array.from(tbl.querySelectorAll(':scope > .tr'));

		var titleRow = isHtmlTable
			? (tbl.querySelector(':scope > thead > tr')
				|| tbl.querySelector(':scope > tbody > tr.table-titles, :scope > tbody > tr.cbi-section-table-titles, :scope > tr.table-titles, :scope > tr.cbi-section-table-titles'))
			: tbl.querySelector(':scope > .tr.table-titles, :scope > .tr.cbi-section-table-titles');

		if (!titleRow && allRows.length && isTableHeaderRow(allRows[0]))
			titleRow = allRows[0];

		var dataRows = allRows.filter(function(r) {
			if (r === titleRow)
				return false;
			if (r.parentNode && r.parentNode.tagName === 'THEAD')
				return false;
			return !r.classList.contains('table-titles')
				&& !r.classList.contains('cbi-section-table-titles')
				&& !r.classList.contains('cbi-section-table-descr');
		});

		if (titleRow) {
			var headers = Array.from(titleRow.children).map(function(cell) {
				return (cell.textContent || '').replace(/\s+/g, ' ').trim();
			});
			if (headers.length >= 2) {
				setAttrIfChanged(tbl, 'data-mf-table', 'cards');
				setAttrIfChanged(titleRow, 'data-mf-table-head', '1');
				var isLeases = tbl.id === 'lease_status_table'
					|| tbl.id === 'lease6_status_table'
					|| tbl.id === 'leases6_status_table';
				var isLeases6 = tbl.id === 'lease6_status_table' || tbl.id === 'leases6_status_table';
				var isAssoc = tbl.classList.contains('assoclist') || tbl.id === 'wifi_assoclist_table';

				dataRows.forEach(function(row) {
					if (row.classList.contains('placeholder'))
						return;
					var cells = Array.from(row.children);
					if (cells.length === 1) {
						setAttrIfChanged(cells[0], 'data-mf-span', 'full');
						return;
					}
					cells.forEach(function(cell, idx) {
						var hdr = headers[idx] || '';
						if (hdr && !cell.getAttribute('data-title'))
							cell.setAttribute('data-title', hdr);

						var txt = (cell.textContent || '').replace(/\s+/g, ' ').trim();
						var hasAction = cell.classList.contains('cbi-section-actions')
							|| cell.getAttribute('data-widget') === 'button'
							|| !!cell.querySelector('button, .btn, .cbi-button');
						var hasComplexWidget = !!cell.querySelector('.ifacebox, .zone-forwards, .cbi-progressbar, input[type="text"], input[type="password"], select, .mf-select, .cbi-dropdown, .cbi-dynlist, textarea');
						var isAssocRate = isAssoc && (idx === 4 || idx === 5);
						var isLongText = !isAssocRate && txt.length > 24;
						var forceFull = hasAction
							|| hasComplexWidget
							|| isLongText
							|| (isLeases && idx === 0)
							|| (isLeases6 && (idx === 1 || idx === 2))
							|| (isAssoc && (idx === 0 || idx === 2));

						if (forceFull)
							setAttrIfChanged(cell, 'data-mf-span', 'full');
						else
							removeAttrIfPresent(cell, 'data-mf-span');
					});
				});
				return;
			}
		}

		// Headerless 2-column key-value table (System / Memory / Storage on Status Overview)
		if (dataRows.length) {
			var allTwoCol = dataRows.every(function(r) {
				return r.classList.contains('placeholder') || r.children.length === 2;
			});
			if (allTwoCol)
				setAttrIfChanged(tbl, 'data-mf-table', 'kv');
		}
	}

	function annotateLuciTablesIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.classList && container.classList.contains('table'))
			annotateLuciTable(container);
		var list = container.querySelectorAll('.table, table.table');
		for (var i = 0; i < list.length; i++)
			annotateLuciTable(list[i]);
	}

	function initMobileTableAnnotator() {
		observeLuciContainers(function(target) {
			annotateLuciTablesIn(target);
			if (typeof MutationObserver === 'function') {
				var pending = false;
				var mo = new MutationObserver(function() {
					if (pending)
						return;
					pending = true;
					requestAnimationFrame(function() {
						pending = false;
						annotateLuciTablesIn(target);
					});
				});
				mo.observe(target, { childList: true, subtree: true });
			}
		});
	}

	initMobileTableAnnotator();

	/* ============================================================================
	 * Drag-and-Drop File Upload Enhancer (.mf-dropzone)
	 * Upgrades LuCI ui.uploadFile() modals & inline <input type="file"> natively
	 * ============================================================================ */
	function formatFileSize(bytes) {
		if (bytes == null || !Number.isFinite(bytes) || bytes < 0)
			return '';
		if (bytes < 1024)
			return bytes + ' B';
		if (bytes < 1048576)
			return (bytes / 1024).toFixed(1) + ' KB';
		if (bytes < 1073741824)
			return (bytes / 1048576).toFixed(2) + ' MB';
		return (bytes / 1073741824).toFixed(2) + ' GB';
	}

	function matchesAcceptRule(file, acceptStr) {
		if (!acceptStr || !String(acceptStr).trim())
			return true;
		var rules = String(acceptStr).split(',').map(function(s) { return s.trim().toLowerCase(); }).filter(Boolean);
		if (!rules.length)
			return true;
		var name = (file.name || '').toLowerCase();
		var type = (file.type || '').toLowerCase();
		return rules.some(function(rule) {
			if (rule === '*' || rule === '*/*')
				return true;
			if (rule.charAt(0) === '.')
				return name.endsWith(rule);
			if (rule.endsWith('/*'))
				return type.indexOf(rule.slice(0, -1)) === 0;
			return type === rule;
		});
	}

	function enhanceFileInput(input) {
		if (!input || input.tagName !== 'INPUT' || input.type !== 'file')
			return;
		if (input._mfDropzone || input.dataset.mfNative === 'true' || !input.parentNode)
			return;

		var zone = document.createElement('div');
		zone.className = 'mf-dropzone';
		zone.setAttribute('role', 'button');
		zone.setAttribute('tabindex', '0');
		zone.setAttribute('aria-label', '拖拽文件到此处，或点击选择文件');

		// Empty / prompt view
		var emptyWrap = document.createElement('div');
		emptyWrap.className = 'mf-dz-empty';

		var icoBox = document.createElement('div');
		icoBox.className = 'mf-dz-ico-box';
		var upSvg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-dz-svg' });
		upSvg.appendChild(createSvgEl('path', { d: 'M12 16V5' }));
		upSvg.appendChild(createSvgEl('path', { d: 'M7.5 9.5L12 5l4.5 4.5' }));
		upSvg.appendChild(createSvgEl('path', { d: 'M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2' }));
		icoBox.appendChild(upSvg);

		var titleEl = document.createElement('div');
		titleEl.className = 'mf-dz-title';
		var titlePrefix = document.createElement('span');
		titlePrefix.className = 'mf-dz-title-prefix';
		titlePrefix.textContent = '将文件拖到此处，或 ';
		var titleLink = document.createElement('span');
		titleLink.className = 'mf-dz-link';
		titleLink.textContent = '点击选择文件';
		titleEl.appendChild(titlePrefix);
		titleEl.appendChild(titleLink);

		var subEl = document.createElement('div');
		subEl.className = 'mf-dz-sub';

		emptyWrap.appendChild(icoBox);
		emptyWrap.appendChild(titleEl);
		emptyWrap.appendChild(subEl);

		// Selected file card view
		var selWrap = document.createElement('div');
		selWrap.className = 'mf-dz-selected';
		selWrap.style.display = 'none';

		var fileIcoBox = document.createElement('div');
		fileIcoBox.className = 'mf-dz-file-ico';
		var docSvg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-dz-svg' });
		docSvg.appendChild(createSvgEl('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }));
		docSvg.appendChild(createSvgEl('path', { d: 'M14 3v5h5' }));
		docSvg.appendChild(createSvgEl('path', { d: 'M9 14l2 2 4-4' }));
		fileIcoBox.appendChild(docSvg);

		var fileMeta = document.createElement('div');
		fileMeta.className = 'mf-dz-file-meta';
		var fileNameEl = document.createElement('div');
		fileNameEl.className = 'mf-dz-file-name';
		var fileSizeEl = document.createElement('div');
		fileSizeEl.className = 'mf-dz-file-size';
		fileMeta.appendChild(fileNameEl);
		fileMeta.appendChild(fileSizeEl);

		var actions = document.createElement('div');
		actions.className = 'mf-dz-actions';
		var replaceBtn = document.createElement('button');
		replaceBtn.type = 'button';
		replaceBtn.className = 'mf-dz-act-btn';
		replaceBtn.textContent = '更换';
		var clearBtn = document.createElement('button');
		clearBtn.type = 'button';
		clearBtn.className = 'mf-dz-act-btn is-clear';
		clearBtn.setAttribute('aria-label', '清除已选文件');
		clearBtn.title = '清除已选文件';
		clearBtn.textContent = '✕';
		actions.appendChild(replaceBtn);
		actions.appendChild(clearBtn);

		selWrap.appendChild(fileIcoBox);
		selWrap.appendChild(fileMeta);
		selWrap.appendChild(actions);

		var errEl = document.createElement('div');
		errEl.className = 'mf-dz-error';
		errEl.style.display = 'none';

		zone.appendChild(emptyWrap);
		zone.appendChild(selWrap);
		zone.appendChild(errEl);

		input._mfDropzone = zone;
		input.classList.add('mf-native-file-hidden');
		input.tabIndex = -1;
		input.setAttribute('aria-hidden', 'true');

		var modal = input.closest('.modal');
		var isLuciUploadModal = !!(modal && !input.closest('.cbi-value, .cbi-section'));
		if (isLuciUploadModal) {
			modal.classList.add('mf-upload-modal');
			zone.classList.add('mf-upload-dropzone');
			var rowContainer = input.parentNode;
			while (rowContainer && rowContainer.parentNode && rowContainer.parentNode !== modal)
				rowContainer = rowContainer.parentNode;

			if (rowContainer && rowContainer.parentNode === modal) {
				var rowBtns = rowContainer.querySelectorAll('button, .btn');
				if (input.parentNode !== rowContainer && input.parentNode.parentNode === rowContainer && rowContainer.children.length >= 2) {
					// Stock LuCI ui.uploadFile() layout: <div style="display:flex"><div class="left"><input><button Browse></div><div class="right"><Cancel><Upload></div></div>
					modal.insertBefore(zone, rowContainer);
					input.parentNode.classList.add('mf-upload-native-browse-hide');
					rowContainer.classList.add('mf-upload-footer');
				} else if (input.parentNode === rowContainer && rowBtns.length >= 2) {
					// Flat button-row layout: [input, Browse, Cancel, Upload]
					modal.insertBefore(zone, rowContainer);
					var nextEl = input.nextElementSibling;
					if (nextEl && nextEl.tagName === 'BUTTON' && rowBtns.length >= 3)
						nextEl.classList.add('mf-upload-native-browse-hide');
					rowContainer.classList.add('mf-upload-footer');
				} else {
					input.parentNode.insertBefore(zone, input.nextSibling);
				}
			} else {
				input.parentNode.insertBefore(zone, input.nextSibling);
			}
		} else {
			input.parentNode.insertBefore(zone, input.nextSibling);
		}

		function showError(msg) {
			if (!msg) {
				errEl.style.display = 'none';
				errEl.textContent = '';
				return;
			}
			errEl.textContent = msg;
			errEl.style.display = '';
		}

		function syncState() {
			var hidden = isLuciUploadModal
				? false
				: (input.hidden || input.style.display === 'none' || input.classList.contains('hidden'));
			zone.style.display = hidden ? 'none' : '';
			zone.classList.toggle('is-disabled', !!input.disabled);
			zone.setAttribute('tabindex', input.disabled ? '-1' : '0');

			var accept = (input.getAttribute('accept') || '').trim();
			var subParts = [];
			if (accept)
				subParts.push('支持格式：' + accept);
			else
				subParts.push(input.multiple ? '支持多文件拖拽或点击浏览' : '支持直接拖拽文件或点击浏览');
			subEl.textContent = subParts.join(' · ');

			var files = input.files;
			if (files && files.length > 0) {
				zone.classList.add('has-file');
				emptyWrap.style.display = 'none';
				selWrap.style.display = 'flex';
				var totalBytes = 0;
				var names = [];
				for (var i = 0; i < files.length; i++) {
					totalBytes += files[i].size || 0;
					names.push(files[i].name);
				}
				var displayName = files.length === 1
					? files[0].name
					: (files[0].name + ' 等 ' + files.length + ' 个文件');
				fileNameEl.textContent = displayName;
				fileNameEl.title = names.join('\n');
				fileSizeEl.textContent = (files.length > 1 ? ('共 ' + files.length + ' 个文件 · ') : '') + formatFileSize(totalBytes) + ' · 支持再次拖入替换';
				showError('');
			} else {
				zone.classList.remove('has-file');
				emptyWrap.style.display = '';
				selWrap.style.display = 'none';
			}
		}

		function assignDroppedFiles(fileList) {
			if (input.disabled || !fileList || !fileList.length)
				return;
			var accept = input.getAttribute('accept') || '';
			var valid = [];
			for (var i = 0; i < fileList.length; i++) {
				if (matchesAcceptRule(fileList[i], accept)) {
					valid.push(fileList[i]);
					if (!input.multiple)
						break;
				}
			}
			if (!valid.length) {
				showError('文件格式不匹配，仅支持：' + accept);
				return;
			}
			showError('');
			try {
				var dt = new DataTransfer();
				valid.forEach(function(f) { dt.items.add(f); });
				input.files = dt.files;
				input.dispatchEvent(new Event('input', { bubbles: true }));
				input.dispatchEvent(new Event('change', { bubbles: true }));
				syncState();
			} catch (e) {
				showError('当前浏览器不支持直接拖放赋值，请点击选择文件');
			}
		}

		var dragDepth = 0;
		function setDragActive(active) {
			zone.classList.toggle('is-dragover', active);
			if (active) {
				titlePrefix.textContent = '松开鼠标即可添加文件';
				titleLink.style.display = 'none';
			} else {
				titlePrefix.textContent = '将文件拖到此处，或 ';
				titleLink.style.display = '';
			}
		}

		zone.addEventListener('click', function(ev) {
			if (input.disabled)
				return;
			if (ev.target && (ev.target === clearBtn || clearBtn.contains(ev.target)))
				return;
			ev.preventDefault();
			input.click();
		});

		zone.addEventListener('keydown', function(ev) {
			if (input.disabled)
				return;
			if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				input.click();
			}
		});

		replaceBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (!input.disabled)
				input.click();
		});

		clearBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (input.disabled)
				return;
			input.value = '';
			try {
				input.files = new DataTransfer().files;
			} catch (e) {}
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
			showError('');
			syncState();
		});

		zone.addEventListener('dragenter', function(ev) {
			if (input.disabled)
				return;
			ev.preventDefault();
			ev.stopPropagation();
			dragDepth++;
			setDragActive(true);
		});

		zone.addEventListener('dragover', function(ev) {
			if (input.disabled)
				return;
			ev.preventDefault();
			ev.stopPropagation();
			if (ev.dataTransfer)
				ev.dataTransfer.dropEffect = 'copy';
			if (!zone.classList.contains('is-dragover'))
				setDragActive(true);
		});

		zone.addEventListener('dragleave', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			dragDepth = Math.max(0, dragDepth - 1);
			if (dragDepth === 0)
				setDragActive(false);
		});

		zone.addEventListener('drop', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			dragDepth = 0;
			setDragActive(false);
			if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length)
				assignDroppedFiles(ev.dataTransfer.files);
		});

		zone._mfAssignFiles = assignDroppedFiles;
		zone._mfSetDrag = setDragActive;

		// If inside a LuCI modal, allow dropping anywhere onto the modal dialog or backdrop overlay cleanly
		if (modal && !modal._mfModalDropBound) {
			modal._mfModalDropBound = true;
			modal.addEventListener('dragover', function(ev) {
				var dz = modal.querySelector('.mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (ev.dataTransfer)
					ev.dataTransfer.dropEffect = 'copy';
				if (dz._mfSetDrag)
					dz._mfSetDrag(true);
			});
			modal.addEventListener('dragleave', function(ev) {
				if (!modal.contains(ev.relatedTarget)) {
					var dz = modal.querySelector('.mf-dropzone');
					if (dz && dz._mfSetDrag)
						dz._mfSetDrag(false);
				}
			});
			modal.addEventListener('drop', function(ev) {
				var dz = modal.querySelector('.mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (dz._mfSetDrag)
					dz._mfSetDrag(false);
				if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length && dz._mfAssignFiles)
					dz._mfAssignFiles(ev.dataTransfer.files);
			});
		}

		var overlay = modal ? modal.closest('#modal_overlay') : null;
		if (overlay && !overlay._mfUploadOverlayBound) {
			overlay._mfUploadOverlayBound = true;
			overlay.addEventListener('dragover', function(ev) {
				var dz = overlay.querySelector('.modal .mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (ev.dataTransfer)
					ev.dataTransfer.dropEffect = 'copy';
				if (dz._mfSetDrag)
					dz._mfSetDrag(true);
			});
			overlay.addEventListener('dragleave', function(ev) {
				if (!overlay.contains(ev.relatedTarget)) {
					var dz = overlay.querySelector('.modal .mf-dropzone');
					if (dz && dz._mfSetDrag)
						dz._mfSetDrag(false);
				}
			});
			overlay.addEventListener('drop', function(ev) {
				var dz = overlay.querySelector('.modal .mf-dropzone');
				if (!dz || dz.style.display === 'none' || dz.classList.contains('is-disabled'))
					return;
				ev.preventDefault();
				if (dz._mfSetDrag)
					dz._mfSetDrag(false);
				if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length && dz._mfAssignFiles)
					dz._mfAssignFiles(ev.dataTransfer.files);
			});
		}

		input.addEventListener('change', syncState);
		if (input.form)
			input.form.addEventListener('reset', function() { setTimeout(syncState, 0); });

		if (typeof MutationObserver === 'function') {
			new MutationObserver(syncState).observe(input, {
				attributes: true,
				attributeFilter: ['disabled', 'hidden', 'style', 'class', 'accept', 'multiple']
			});
		}

		syncState();
	}

	function enhanceFileInputsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'INPUT' && container.type === 'file') {
			enhanceFileInput(container);
			return;
		}
		var list = container.querySelectorAll('input[type="file"]');
		for (var i = 0; i < list.length; i++)
			enhanceFileInput(list[i]);
	}

	function initFileDropzones() {
		observeLuciContainers(function(target) {
			enhanceFileInputsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-dropzone'))
									enhanceFileInputsIn(n);
							}
						}
					}
				}).observe(target, { childList: true, subtree: true });
			}
		});
	}

	initFileDropzones();

	/* ============================================================================
	 * Semantic Progress Bar Levels (cbi-progressbar: ok / warn / danger)
	 * Mirrors the dashboard "router status" accent -> amber -> red hierarchy
	 * ============================================================================ */
	function progressInnerDiv(bar) {
		var kids = bar.children || [];
		for (var i = 0; i < kids.length; i++) {
			if (kids[i].tagName === 'DIV')
				return kids[i];
		}
		return null;
	}

	function parseProgressPercent(bar) {
		var pct = null;
		var inner = progressInnerDiv(bar);
		if (inner && inner.style && inner.style.width) {
			var m = String(inner.style.width).match(/(\d+(?:\.\d+)?)\s*%/);
			if (m)
				pct = parseFloat(m[1]);
		}
		if (pct === null) {
			var tm = String(bar.getAttribute('title') || '').match(/(\d+(?:\.\d+)?)\s*%/);
			if (tm)
				pct = parseFloat(tm[1]);
		}
		return pct;
	}

	function applyProgressLevel(bar) {
		if (!bar || !bar.classList || !bar.classList.contains('cbi-progressbar'))
			return;
		var pct = parseProgressPercent(bar);
		var level = 'ok';
		if (pct !== null && pct >= 90)
			level = 'danger';
		else if (pct !== null && pct >= 75)
			level = 'warn';
		/* Only write on change to avoid observer feedback loops */
		if (bar.getAttribute('data-mf-level') !== level)
			bar.setAttribute('data-mf-level', level);
	}

	function enhanceProgressBarsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		applyProgressLevel(container);
		if (!container.querySelectorAll)
			return;
		var list = container.querySelectorAll('.cbi-progressbar');
		for (var i = 0; i < list.length; i++)
			applyProgressLevel(list[i]);
	}

	function initProgressBarLevels() {
		observeLuciContainers(function(target) {
			enhanceProgressBarsIn(target);
			if (typeof MutationObserver !== 'function')
				return;
			new MutationObserver(function(mutations) {
				for (var i = 0; i < mutations.length; i++) {
					var mut = mutations[i];
					if (mut.type === 'attributes') {
						var t = mut.target;
						if (!t || !t.classList)
							continue;
						if (t.classList.contains('cbi-progressbar'))
							applyProgressLevel(t);
						else if (t.parentNode && t.parentNode.classList && t.parentNode.classList.contains('cbi-progressbar'))
							applyProgressLevel(t.parentNode);
						continue;
					}
					if (mut.addedNodes && mut.addedNodes.length) {
						for (var j = 0; j < mut.addedNodes.length; j++) {
							var n = mut.addedNodes[j];
							if (n && n.nodeType === 1)
								enhanceProgressBarsIn(n);
						}
					}
				}
			}).observe(target, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['style', 'title']
			});
		});
	}

	initProgressBarLevels();

	/* ============================================================================
	 * Status → Firewall (iptables / nftables) Target Column -> Soft Action Pills
	 * Page gated: zero work (no observer, no query) on every other page
	 * ============================================================================ */
	function initFirewallTargetPills() {
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (!/^admin-status-(?:iptables|nftables)/.test(page))
			return;

		var TARGET_LABELS = ['目标', 'target', '动作', 'action'];
		var INFO_TARGETS = ['RETURN', 'MASQUERADE', 'SNAT', 'DNAT', 'REDIRECT', 'TCPMSS', 'MARK', 'NOTRACK', 'LOG', 'FLOWOFFLOAD'];
		var CHAIN_NAME_RE = /^[A-Za-z0-9_.:-]+$/;

		function toneForTarget(txt) {
			if (txt === 'ACCEPT')
				return 'tone-ok';
			if (txt === 'DROP' || txt === 'REJECT' || txt === 'reject')
				return 'tone-danger';
			if (INFO_TARGETS.indexOf(txt) !== -1)
				return 'tone-info';
			if (CHAIN_NAME_RE.test(txt) && txt !== '-' && txt !== '--')
				return 'tone-muted';
			return null;
		}

		function headerRowOf(tbl) {
			return tbl.querySelector(':scope > thead > tr')
				|| tbl.querySelector(':scope > .tr.table-titles')
				|| tbl.querySelector(':scope > .tr.cbi-section-table-titles')
				|| tbl.querySelector(':scope > tbody > tr.table-titles')
				|| tbl.querySelector(':scope > tbody > tr.cbi-section-table-titles');
		}

		function targetIndex(tbl) {
			var row = headerRowOf(tbl);
			if (!row)
				return -1;
			var cells = row.children;
			for (var i = 0; i < cells.length; i++) {
				var label = (cells[i].textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
				if (label && TARGET_LABELS.indexOf(label) !== -1)
					return i;
			}
			return -1;
		}

		/* Only rewrite plain text cells: skip widgets, links, badges and existing pills */
		function isPlainCell(cell) {
			if (!cell || cell.dataset.mfTargetPill)
				return false;
			return !cell.querySelector('a, button, input, select, textarea, img, svg, strong, em, code, .mf-pill, .btn, .cbi-button, .ifacebadge, .label, .cbi-tooltip, span[class]');
		}

		function decorateTable(tbl) {
			if (!tbl || tbl.nodeType !== 1)
				return;
			var idx = tbl._mfTargetIndex;
			if (idx == null || idx < 0) {
				idx = targetIndex(tbl);
				/* Only cache a positive hit: rows may still be rendering on first scan */
				if (idx >= 0)
					tbl._mfTargetIndex = idx;
			}
			if (idx < 0)
				return;

			var rows = tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr');
			for (var i = 0; i < rows.length; i++) {
				var row = rows[i];
				if (row.classList.contains('table-titles') || row.classList.contains('cbi-section-table-titles') || row.classList.contains('placeholder'))
					continue;

				var cell = row.children[idx];
				if (!isPlainCell(cell))
					continue;

				var txt = (cell.textContent || '').replace(/\s+/g, ' ').trim();
				if (!txt)
					continue;

				var tone = toneForTarget(txt);
				if (!tone)
					continue;

				var pill = document.createElement('span');
				pill.className = 'mf-pill is-mono ' + tone;
				pill.textContent = txt;
				cell.textContent = '';
				cell.appendChild(pill);
				cell.dataset.mfTargetPill = txt;
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.classList && container.classList.contains('table'))
				decorateTable(container);
			var list = container.querySelectorAll('.table');
			for (var i = 0; i < list.length; i++)
				decorateTable(list[i]);
		}

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initFirewallTargetPills();

	/* ============================================================================
	 * Status → System Log / Kernel Log (syslog / dmesg) → Terminal Card Toolbar
	 * Page gated: zero work (no observer, no query, no timer) on every other page
	 * ============================================================================ */
	function initLogViewerToolbar() {
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (!/^admin-status-(?:syslog|dmesg)/.test(page))
			return;

		var LOG_SELECTOR = '#syslog, #content_syslog textarea';

		/* Split a log blob into lines, dropping the trailing empty line of a final newline */
		function toLines(text) {
			var lines = String(text || '').split(/\r?\n/);
			if (lines.length && lines[lines.length - 1] === '')
				lines.pop();
			return lines;
		}

		function makeButton(label, title) {
			var btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'mf-log-btn';
			btn.textContent = label;
			if (title)
				btn.title = title;
			return btn;
		}

		function enhance(el) {
			if (!el || el.nodeType !== 1 || el.tagName !== 'TEXTAREA')
				return;
			if (el.dataset.mfLogEnhanced === '1')
				return;
			/* Already wrapped by a previous run (e.g. container re-attach) */
			if (el.closest && el.closest('.mf-log-card')) {
				el.dataset.mfLogEnhanced = '1';
				return;
			}
			var parent = el.parentNode;
			if (!parent)
				return;

			var card = document.createElement('div');
			card.className = 'mf-log-card';

			var toolbar = document.createElement('div');
			toolbar.className = 'mf-log-toolbar';

			var left = document.createElement('div');
			left.className = 'mf-log-toolbar-left';

			var filter = document.createElement('input');
			filter.type = 'search';
			filter.className = 'mf-log-filter';
			filter.placeholder = '过滤日志关键字...';
			filter.setAttribute('aria-label', '过滤日志关键字');
			filter.setAttribute('autocomplete', 'off');
			filter.setAttribute('spellcheck', 'false');

			var count = document.createElement('span');
			count.className = 'mf-pill mf-log-count';
			count.textContent = '0 行';

			var actions = document.createElement('div');
			actions.className = 'mf-log-toolbar-actions';

			var wrapBtn = makeButton('自动换行', '切换日志自动换行');
			var bottomBtn = makeButton('滚到底部', '跳转到日志末尾');
			var copyBtn = makeButton('复制', '复制当前日志内容');

			left.appendChild(filter);
			left.appendChild(count);
			actions.appendChild(wrapBtn);
			actions.appendChild(bottomBtn);
			actions.appendChild(copyBtn);
			toolbar.appendChild(left);
			toolbar.appendChild(actions);

			/* Wrap in place: the textarea keeps id / readonly / wrap and all native handlers */
			parent.insertBefore(card, el);
			card.appendChild(toolbar);
			card.appendChild(el);

			el.classList.add('mf-log-textarea');
			el.dataset.mfLogEnhanced = '1';

			var rawText = '';
			var keyword = '';
			var lastApplied = null;
			var isSoft = true;
			var copyTimer = null;

			el.wrap = 'soft';
			el.classList.add('is-wrap');
			wrapBtn.classList.add('is-active');
			wrapBtn.setAttribute('aria-pressed', 'true');

			/* Render el.value from rawText, honouring the current filter keyword */
			function render() {
				var text = String(rawText || '');
				var lines = toLines(text);
				var total = lines.length;

				if (!keyword) {
					el.value = text;
					lastApplied = el.value;
					count.textContent = total + ' 行';
					return;
				}

				var needle = keyword.toLowerCase();
				var matched = [];
				for (var i = 0; i < lines.length; i++) {
					if (lines[i].toLowerCase().indexOf(needle) !== -1)
						matched.push(lines[i]);
				}
				el.value = matched.join('\n');
				lastApplied = el.value;
				count.textContent = matched.length + ' / ' + total + ' 行';
			}

			/* Pick up asynchronous LuCI log writes (poll / XHR) without fighting our own writes */
			function sync(force) {
				var value = el.value;
				if (!force && value === lastApplied)
					return;
				rawText = value;
				render();
			}

			filter.addEventListener('input', function() {
				if (el.value !== lastApplied)
					rawText = el.value;
				keyword = String(filter.value || '').trim();
				render();
			});

			wrapBtn.addEventListener('click', function() {
				isSoft = !isSoft;
				el.wrap = isSoft ? 'soft' : 'off';
				el.classList.toggle('is-wrap', isSoft);
				wrapBtn.classList.toggle('is-active', isSoft);
				wrapBtn.setAttribute('aria-pressed', String(isSoft));
			});

			bottomBtn.addEventListener('click', function() {
				el.scrollTop = el.scrollHeight;
			});

			copyBtn.addEventListener('click', function() {
				var text = el.value || '';

				function copied() {
					copyBtn.textContent = '已复制';
					copyBtn.classList.add('is-active');
					if (copyTimer)
						clearTimeout(copyTimer);
					copyTimer = setTimeout(function() {
						copyTimer = null;
						copyBtn.textContent = '复制';
						copyBtn.classList.remove('is-active');
					}, 1500);
				}

				function legacyCopy() {
					var ta = document.createElement('textarea');
					ta.value = text;
					ta.setAttribute('readonly', 'readonly');
					ta.style.position = 'fixed';
					ta.style.top = '-1000px';
					ta.style.opacity = '0';
					document.body.appendChild(ta);
					ta.select();
					var ok = false;
					try {
						ok = document.execCommand('copy');
					}
					catch (e) {
						ok = false;
					}
					document.body.removeChild(ta);
					if (ok)
						copied();
				}

				if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
					navigator.clipboard.writeText(text).then(copied, legacyCopy);
					return;
				}
				legacyCopy();
			});

			sync(true);

			/* LuCI fills the textarea after render: re-read once the DOM settles */
			setTimeout(function() { sync(false); }, 200);
			setTimeout(function() { sync(false); }, 800);

			var timer = setInterval(function() {
				if (!document.body.contains(el) || el.dataset.mfLogEnhanced !== '1') {
					clearInterval(timer);
					return;
				}
				sync(false);
			}, 700);
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches(LOG_SELECTOR))
				enhance(container);
			var list = container.querySelectorAll(LOG_SELECTOR);
			for (var i = 0; i < list.length; i++)
				enhance(list[i]);
		}

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initLogViewerToolbar();

	/* ============================================================================
	 * Status → Routes: neighbor states and interface pills
	 * Page gated: no table queries or observers outside the routes page
	 * ============================================================================ */
	function initStatusRoutesPills() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-status-routes')
			return;

		var STATE_TONES = {
			REACHABLE: 'tone-ok',
			STALE: 'tone-warn',
			DELAY: 'tone-warn',
			PROBE: 'tone-warn',
			FAILED: 'tone-danger',
			INCOMPLETE: 'tone-danger',
			PERMANENT: 'tone-info',
			NOARP: 'tone-info'
		};
		var INTERFACE_HEADER = /接口|interface|设备|device/i;
		var INTERFACE_NAME = /^[a-zA-Z0-9_.:-]{1,24}$/;

		function rowCells(row) {
			var cells = [];
			for (var i = 0; i < row.children.length; i++) {
				var cell = row.children[i];
				if (cell.tagName === 'TD' || cell.tagName === 'TH' ||
					(cell.classList && (cell.classList.contains('td') || cell.classList.contains('th'))))
					cells.push(cell);
			}
			return cells;
		}

		function setPill(cell, text, tone) {
			var pill = document.createElement('span');
			pill.className = 'mf-pill is-mono ' + tone;
			pill.textContent = text;
			cell.textContent = '';
			cell.appendChild(pill);
			cell.dataset.mfRoutePill = text;
		}

		function decorateTable(table) {
			var rows = table.querySelectorAll('.tr, tr');
			var headerLabels = [];
			for (var r = 0; r < rows.length; r++) {
				var cells = rowCells(rows[r]);
				if (!cells.length)
					continue;
				var isHeader = false;
				for (var h = 0; h < cells.length; h++) {
					if (cells[h].tagName === 'TH' || (cells[h].classList && cells[h].classList.contains('th'))) {
						isHeader = true;
						break;
					}
				}
				if (isHeader) {
					headerLabels = cells.map(function(cell) { return cell.textContent.trim(); });
					continue;
				}

				for (var c = 0; c < cells.length; c++) {
					var cell = cells[c];
					if (cell.children.length)
						continue;
					var text = String(cell.textContent || '').trim();
					if (!text)
						continue;

					var state = text.toUpperCase();
					var tone = Object.prototype.hasOwnProperty.call(STATE_TONES, state) ? STATE_TONES[state] : '';
					if (tone) {
						setPill(cell, text, tone);
						continue;
					}

					var label = cell.getAttribute('data-title') || headerLabels[c] || '';
					if (INTERFACE_HEADER.test(label) && text !== '-' && INTERFACE_NAME.test(text))
						setPill(cell, text, 'tone-muted');
				}
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches('.table, table.table'))
				decorateTable(container);
			var tables = container.querySelectorAll('.table, table.table');
			for (var i = 0; i < tables.length; i++)
				decorateTable(tables[i]);
		}

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initStatusRoutesPills();

	/* ============================================================================
	 * Status → Realtime Connections: protocol pills
	 * Page gated: no table queries or observers outside the connections page
	 * ============================================================================ */
	function initRealtimeConnectionPills() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-status-realtime-connections')
			return;

		var PROTOCOL_TONES = {
			TCP: 'tone-info',
			UDP: 'tone-ok',
			ICMP: 'tone-warn',
			ICMPV6: 'tone-warn',
			IPV4: 'tone-muted',
			IPV6: 'tone-muted'
		};

		function decorateTable(table) {
			var cells = table.querySelectorAll('.td, td');
			for (var i = 0; i < cells.length; i++) {
				var cell = cells[i];
				if (cell.children.length)
					continue;
				var rawText = String(cell.textContent || '').trim();
				if (!rawText)
					continue;

				var protocol = rawText.toUpperCase();
				var tone = Object.prototype.hasOwnProperty.call(PROTOCOL_TONES, protocol) ? PROTOCOL_TONES[protocol] : '';
				if (!tone)
					continue;

				var pill = document.createElement('span');
				pill.className = 'mf-pill is-mono ' + tone;
				pill.textContent = protocol;
				cell.textContent = '';
				cell.appendChild(pill);
				cell.dataset.mfRealtimePill = protocol;
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches('.table:not(.mf-rt-stats), #connections'))
				decorateTable(container);
			var tables = container.querySelectorAll('.table:not(.mf-rt-stats), #connections');
			for (var i = 0; i < tables.length; i++)
				decorateTable(tables[i]);
		}

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initRealtimeConnectionPills();

	if (!nav)
		return;

	var icons = {
		home: 'M3 10l9-7 9 7M5 9v12h14V9M9 21v-7h6v7',
		status: 'M3 12h4l3-7 4 14 3-7h4',
		system: 'M5 4h14v5H5zM5 15h14v5H5zM8 6.5h.1M8 17.5h.1',
		services: 'M12 3l3 5 6 1-4 5 1 7-6-3-6 3 1-7-4-5 6-1z',
		network: 'M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3',
		nas: 'M4 3h16v18H4zM4 9h16M4 15h16M8 6h.1M8 12h.1M8 18h.1',
		vpn: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM9 12l2 2 4-4',
		store: 'M3 8h18l-2 5H5zM5 13v8h14v-8M7 3h10l4 5',
		logout: 'M9 4H4v16h5M10 12h11M17 8l4 4-4 4',
		generic: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'
	};

	function direct(li, tag) {
		return Array.from(li.children).find(function(n) { return n.tagName === tag; });
	}

	function createIcon(path) {
		var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('aria-hidden', 'true');
		svg.setAttribute('class', 'mf-nav-icon');
		var p = document.createElementNS(svg.namespaceURI, 'path');
		p.setAttribute('d', path);
		svg.appendChild(p);
		return svg;
	}

	function identify(a) {
		var href = a.getAttribute('href') || '';
		var label = a.textContent.trim();
		if (label === '退出' || /logout/.test(href))
			return 'logout';
		if (/maofan|dashboard/.test(href))
			return 'home';
		return ['status', 'system', 'services', 'network', 'nas', 'vpn', 'store'].find(function(k) {
			return href.indexOf('/' + k) !== -1;
		}) || ({
			状态: 'status',
			系统: 'system',
			服务: 'services',
			网络: 'network',
			NAS: 'nas',
			VPN: 'vpn',
			iStore: 'store'
		}[label]) || 'generic';
	}

	function identifyLabel(a, label) {
		return ({
			总览: 'home',
			主页: 'home',
			状态: 'status',
			系统: 'system',
			服务: 'services',
			网络: 'network',
			NAS: 'nas',
			VPN: 'vpn',
			iStore: 'store',
			退出: 'logout'
		}[label]) || identify(a);
	}

	function dedupeTopMenu() {
		var topItems = Array.from(nav.children).filter(function(n) { return n.tagName === 'LI'; });
		if (topItems.length < 2)
			return;

		// Guard against an older browser-cached menu-maofan.js appending a duplicate
		// copy of the menu below the SSR items rendered by header.htm.
		if (nav.getAttribute('data-mf-ssr') === '1' && nav.getAttribute('data-mf-rebuilt') !== '1') {
			var hasSsrItem = topItems.some(function(li) {
				return li.getAttribute('data-mf-ssr-item') === '1';
			});
			if (hasSsrItem) {
				topItems.forEach(function(li) {
					if (li.getAttribute('data-mf-ssr-item') !== '1' && li.parentNode === nav)
						nav.removeChild(li);
				});
				topItems = Array.from(nav.children).filter(function(n) { return n.tagName === 'LI'; });
			}
		}

		var seen = {};
		topItems.forEach(function(li) {
			var a = direct(li, 'A');
			if (!a)
				return;
			var sub = direct(li, 'UL');
			var lblNode = a.querySelector('.mf-nav-label');
			var lbl = (lblNode ? lblNode.textContent : a.textContent).replace(/&darr;|↓/g, '').replace(/\s+/g, ' ').trim();
			var href = sub ? '#' : (a.getAttribute('href') || '').replace(/\/+$/, '');
			var key = (sub ? 'B:' : 'L:' + href + ':') + lbl;
			if (!lbl)
				return;
			if (seen[key]) {
				if (li.parentNode === nav)
					nav.removeChild(li);
			} else {
				seen[key] = true;
			}
		});
	}

	function decorate() {
		dedupeTopMenu();
		Array.from(nav.querySelectorAll('li')).forEach(function(li, index) {
			var a = direct(li, 'A');
			var list = direct(li, 'UL');
			if (!a || a.dataset.mfNav)
				return;
			a.dataset.mfNav = '1';
			var label = a.textContent.replace(/&darr;|↓/g, '').trim();
			a.textContent = '';
			if (li.parentElement === nav) {
				a.appendChild(createIcon(icons[identifyLabel(a, label)] || icons.generic));
				if (label)
					a.setAttribute('title', label);
			}
			var text = document.createElement('span');
			text.className = 'mf-nav-label';
			text.textContent = label;
			a.appendChild(text);
			if (list) {
				li.classList.add('mf-branch');
				list.id = list.id || ('mf-submenu-' + index);
				a.setAttribute('role', 'button');
				a.setAttribute('aria-controls', list.id);
				var arrow = document.createElement('span');
				arrow.className = 'mf-nav-chevron';
				arrow.textContent = '›';
				arrow.setAttribute('aria-hidden', 'true');
				a.appendChild(arrow);
				var current = Array.from(list.querySelectorAll('a[href]')).some(function(child) {
					try {
						var childPath = new URL(child.href).pathname.replace(/\/+$/, '');
						var nowPath = location.pathname.replace(/\/+$/, '');
						return childPath === nowPath || (childPath && nowPath.indexOf(childPath + '/') === 0);
					} catch (e) {
						return false;
					}
				});
				li.classList.toggle('mf-current-branch', current);
				var autoOpen = current && !isTopNav();
				li.classList.toggle('mf-open', autoOpen);
				a.setAttribute('aria-expanded', String(autoOpen));
			} else {
				try {
					var targetPath = new URL(a.href).pathname.replace(/\/+$/, '');
					var curPath = location.pathname.replace(/\/+$/, '');
					var isHomeRoot = /\/dashboard$/.test(targetPath) && (curPath === '' || /\/cgi-bin\/luci(\/admin)?$/.test(curPath));
					var isSubPath = targetPath && curPath.indexOf(targetPath + '/') === 0;
					if (targetPath === curPath || isHomeRoot || isSubPath) {
						li.classList.add('mf-current');
						a.setAttribute('aria-current', 'page');
					}
				} catch (e) {}
			}
		});
	}

	function setBranchOpen(li, open, animate) {
		var link = direct(li, 'A');
		var list = direct(li, 'UL');
		if (link && li.classList.contains('mf-branch'))
			link.setAttribute('aria-expanded', String(!!open));
		if (!list) {
			li.classList.toggle('mf-open', !!open);
			return;
		}
		if (list._mfAnimTimer) {
			clearTimeout(list._mfAnimTimer);
			list._mfAnimTimer = null;
		}
		if (list._mfAnimEnd) {
			list.removeEventListener('transitionend', list._mfAnimEnd);
			list._mfAnimEnd = null;
		}

		var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!animate || isTopNav() || reduced) {
			list.style.transition = '';
			list.style.height = '';
			li.classList.toggle('mf-open', !!open);
			return;
		}

		var isCurrentlyOpen = li.classList.contains('mf-open');
		var curH = list.getBoundingClientRect().height;

		if (open) {
			if (isCurrentlyOpen && !list.style.height)
				return;
			list.style.transition = 'none';
			list.style.height = 'auto';
			var targetH = list.scrollHeight;
			list.style.height = curH + 'px';
			void list.offsetHeight;
			list.style.transition = '';
			li.classList.add('mf-open');
			list.style.height = targetH + 'px';

			var onOpenEnd = function(ev) {
				if (ev && (ev.target !== list || (ev.propertyName && ev.propertyName !== 'height')))
					return;
				if (list._mfAnimTimer) {
					clearTimeout(list._mfAnimTimer);
					list._mfAnimTimer = null;
				}
				if (list._mfAnimEnd) {
					list.removeEventListener('transitionend', list._mfAnimEnd);
					list._mfAnimEnd = null;
				}
				if (li.classList.contains('mf-open'))
					list.style.height = '';
			};
			list._mfAnimEnd = onOpenEnd;
			list.addEventListener('transitionend', onOpenEnd);
			list._mfAnimTimer = setTimeout(onOpenEnd, 280);
		} else {
			if (!isCurrentlyOpen && curH === 0) {
				list.style.transition = '';
				list.style.height = '';
				return;
			}
			list.style.transition = 'none';
			list.style.height = curH + 'px';
			void list.offsetHeight;
			list.style.transition = '';
			li.classList.remove('mf-open');
			list.style.height = '0px';

			var onCloseEnd = function(ev) {
				if (ev && (ev.target !== list || (ev.propertyName && ev.propertyName !== 'height')))
					return;
				if (list._mfAnimTimer) {
					clearTimeout(list._mfAnimTimer);
					list._mfAnimTimer = null;
				}
				if (list._mfAnimEnd) {
					list.removeEventListener('transitionend', list._mfAnimEnd);
					list._mfAnimEnd = null;
				}
				if (!li.classList.contains('mf-open'))
					list.style.height = '';
			};
			list._mfAnimEnd = onCloseEnd;
			list.addEventListener('transitionend', onCloseEnd);
			list._mfAnimTimer = setTimeout(onCloseEnd, 280);
		}
	}

	nav.addEventListener('click', function(event) {
		var a = event.target.closest('a');
		if (!a || !nav.contains(a))
			return;
		var li = a.parentElement;
		if (!li.classList.contains('mf-branch'))
			return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (isCollapsed() && window.innerWidth > 800) {
			applySidebar(false);
			try { localStorage.setItem('maofan-sidebar', 'expanded'); } catch (e) {}
			Array.from(li.parentElement.children).forEach(function(sibling) {
				if (sibling !== li && sibling.classList.contains('mf-branch'))
					setBranchOpen(sibling, false, false);
			});
			setBranchOpen(li, true, true);
			return;
		}
		var open = !li.classList.contains('mf-open');
		Array.from(li.parentElement.children).forEach(function(sibling) {
			if (sibling !== li && sibling.classList.contains('mf-branch'))
				setBranchOpen(sibling, false, true);
		});
		setBranchOpen(li, open, true);
	}, true);

	// Close open top-nav dropdown menus when clicking outside the nav bar
	document.addEventListener('click', function(event) {
		if (!isTopNav() || nav.contains(event.target))
			return;
		Array.from(nav.querySelectorAll('li.mf-branch.mf-open')).forEach(function(branch) {
			setBranchOpen(branch, false, true);
		});
	});

	nav.addEventListener('keydown', function(event) {
		if (event.key === ' ' && event.target.getAttribute('role') === 'button') {
			event.preventDefault();
			event.target.click();
		}
		if (event.key === 'Escape') {
			var li = event.target.closest('.mf-branch');
			if (li) {
				setBranchOpen(li, false, true);
				var trigger = direct(li, 'A');
				if (trigger)
					trigger.focus();
			}
		}
	});

	if (mobile) {
		mobile.onclick = function() {
			var open = nav.classList.toggle('mf-mobile-open');
			mobile.setAttribute('aria-expanded', String(open));
		};
	}

	var sidebarHeader = document.querySelector('body > header');
	if (sidebarHeader) {
		var saveSidebarScroll = function() {
			try {
				if (window.innerWidth > 800)
					sessionStorage.setItem('mf-sidebar-scroll', String(Math.round(sidebarHeader.scrollTop)));
			} catch (e) {}
		};
		var scrollTimer = null;
		sidebarHeader.addEventListener('scroll', function() {
			if (scrollTimer)
				return;
			scrollTimer = setTimeout(function() {
				scrollTimer = null;
				saveSidebarScroll();
			}, 120);
		}, { passive: true });
		window.addEventListener('pagehide', saveSidebarScroll);
	}

	decorate();
	new MutationObserver(decorate).observe(nav, { childList: true, subtree: true });
})();
