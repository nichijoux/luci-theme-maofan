function initThemePageRuntime(observeLuciContainers, version) {
	var mounts = Object.create(null);
	var mounted = Object.create(null);
	var loads = Object.create(null);
	var runtime = {
		normalizeText: normalizeText, setAttrIfChanged: setAttrIfChanged,
		removeAttrIfPresent: removeAttrIfPresent, setTextIfChanged: setTextIfChanged,
		setTooltip: setTooltip,
		setStatusCardCollapsed: setStatusCardCollapsed,
		createSvgEl: createSvgEl, createSvgIcon: createSvgIcon, THEME_ICON_PATHS: THEME_ICON_PATHS,
		formatFileSize: formatFileSize, normalizePath: normalizePath, createDragDepth: createDragDepth,
		observeLuciContainers: observeLuciContainers,
		resolvePage: function() {
			var page = (document.body && (document.body.getAttribute('data-page') || document.body.dataset.page)) || '';
			var path = (window.location && window.location.pathname) || '';
			var match = path.match(/\/admin\/(system|status)\/(crontab|iptables|nftables|routes|processes|opkg|packages|package-manager)\/?$/);
			return match ? 'admin-' + match[1] + '-' + match[2] : page;
		},
		registerPage: function(key, mount) {
			if (mounted[key] || typeof mount !== 'function') return;
			mounts[key] = mount;
			mounted[key] = true;
			try { mount(observeLuciContainers, createSvgEl); }
			catch (error) { delete mounted[key]; delete mounts[key]; throw error; }
		},
		loadPage: function() {
			var page = runtime.resolvePage();
			var key = page === 'admin-system-crontab' ? 'crontab'
				: /^admin-status-(iptables|nftables)$/.test(page) ? 'firewall-status'
				: /^admin-status-(routes|processes)$/.test(page) ? 'routes-processes'
				: /^admin-system-(opkg|packages|package-manager)$/.test(page) ? 'package-upload' : null;
			if (!key) return Promise.resolve();
			if (key === 'package-upload' && (!window.L || !window.L.hasViewPermission() || !window.crypto))
				return Promise.resolve();
			if (loads[key]) return loads[key];
			if (mounted[key]) return Promise.resolve();
			var base = '/luci-static/maofan';
			var scripts = document.getElementsByTagName('script');
			for (var i = scripts.length - 1; i >= 0; i--) {
				var match = (scripts[i].getAttribute('src') || '').match(/^(.*)\/theme\.js(?:[?#].*)?$/);
				if (match) { base = match[1]; break; }
			}
			loads[key] = new Promise(function(resolve, reject) {
				var script = document.createElement('script');
				script.src = base + '/pages/' + key + '.js?v=' + version;
				script.async = true;
				script.onload = function() {
					if (mounted[key]) resolve();
					else { script.remove(); reject(new Error('Page bundle did not register: ' + key)); }
				};
				script.onerror = function() { script.remove(); reject(new Error('Unable to load ' + script.src)); };
				document.head.appendChild(script);
			}).catch(function(error) { delete loads[key]; throw error; });
			return loads[key];
		}
	};
	window.__mfThemeRuntime = runtime;
	function discover() { runtime.loadPage().catch(function() {}); }
	document.addEventListener('mf:luci-mutations', discover);
	discover();
	return runtime;
}

function mountTheme() {
	// Clear stale LuCI sessionStorage menu cache when theme version changes
	var THEME_VER = '1.5.0-r1';
	try {
		if (localStorage.getItem('maofan-menu-ver') !== THEME_VER) {
			sessionStorage.removeItem('luci-session-store');
			localStorage.setItem('maofan-menu-ver', THEME_VER);
		}
	} catch (e) {}

	var root = document.documentElement;
	var collapseBtn = document.getElementById('mf-sidebar-toggle');
	var settingsTrigger = document.getElementById('mf-settings-trigger');
	var nav = document.getElementById('topmenu');
	var mobile = document.getElementById('mf-menu-toggle');
	mountThemeChangelog();
	mountThemeGuide();
	mountThemeToast();
	mountThemeCommandPalette();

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
			var tipLabel = collapsed ? '展开侧边栏' : '折叠侧边栏';
			collapseBtn.setAttribute('aria-expanded', String(!collapsed));
			setTooltip(collapseBtn, tipLabel, collapsed ? 'right' : 'top');
			collapseBtn.setAttribute('aria-label', tipLabel);
		}
		var tipPos = collapsed ? 'right' : 'top';
		var modeBtn = document.querySelector('.mf-mode-switch button[data-mode-toggle]');
		if (modeBtn) {
			var modeTip = modeBtn.getAttribute('data-mf-tooltip') || modeBtn.getAttribute('aria-label') || '切换外观主题';
			setTooltip(modeBtn, modeTip, tipPos);
		}
		var cmdBtn = document.getElementById('mf-cmd-trigger');
		if (cmdBtn) {
			var cmdShortcut = (window.mfCommandPalette && window.mfCommandPalette.shortcutLabel) || 'Ctrl+K';
			setTooltip(cmdBtn, '搜索页面和操作 (' + cmdShortcut + ')', tipPos);
		}
		var guideBtn = document.getElementById('mf-guide-trigger');
		if (guideBtn)
			setTooltip(guideBtn, '使用引导', tipPos);
		if (settingsTrigger)
			setTooltip(settingsTrigger, '主题与仪表盘设置', tipPos);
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
	var luciContainers = new Map();
	var pendingLuciRoots = new Set();
	var pendingLuciMutations = [];
	var luciFrame = null;

	function flushLuciMutations() {
		luciFrame = null;
		var roots = Array.from(pendingLuciRoots).filter(function(root, i, all) {
			return root.isConnected !== false && !all.some(function(other) {
				return other !== root && other.contains(root);
			});
		});
		var records = pendingLuciMutations;
		pendingLuciRoots.clear();
		pendingLuciMutations = [];
		luciContainerListeners.slice().forEach(function(listener) {
			roots.forEach(listener.scan);
			if (listener.batch)
				listener.batch(records, roots);
		});
		document.dispatchEvent(new CustomEvent('mf:luci-mutations', { detail: { roots: roots, mutations: records } }));
	}

	function queueLuciMutations(records) {
		records.forEach(function(record) {
			var target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
			if (!target)
				return;
			var context = target.closest('.table, table, .cbi-value, .zonebadge, .ifacebox-head, .zone-forwards');
			if (context)
				pendingLuciRoots.add(context);
			else if (record.type !== 'childList' || !record.addedNodes.length)
				pendingLuciRoots.add(target);
			Array.from(record.addedNodes || []).forEach(function(node) {
				if (node.nodeType === 1)
					pendingLuciRoots.add(node);
				else
					pendingLuciRoots.add(target);
			});
		});
		pendingLuciMutations.push.apply(pendingLuciMutations, records);
		if (luciFrame === null)
			luciFrame = requestAnimationFrame(flushLuciMutations);
	}

	function attachLuciContainer(container) {
		if (!container || luciContainers.has(container))
			return;
		var observer = null;
		if (typeof MutationObserver === 'function') {
			observer = new MutationObserver(queueLuciMutations);
			observer.observe(container, {
				childList: true, subtree: true, characterData: true,
				attributes: true, attributeFilter: ['src', 'style', 'title', 'data-tab-active', 'data-hide-empty']
			});
		}
		luciContainers.set(container, observer);
		luciContainerListeners.slice().forEach(function(listener) { listener.scan(container); });
	}

	function observeLuciContainers(scan, batch) {
		var listener = { scan: scan, batch: batch };
		luciContainerListeners.push(listener);
		luciContainers.forEach(function(observer, container) { scan(container); });
		return function() {
			var index = luciContainerListeners.indexOf(listener);
			if (index !== -1)
				luciContainerListeners.splice(index, 1);
		};
	}

	attachLuciContainer(document.getElementById('maincontent'));
	attachLuciContainer(document.getElementById('modal_overlay'));
	if (document.body && typeof MutationObserver === 'function') {
		new MutationObserver(function(records) {
			luciContainers.forEach(function(observer, container) {
				if (!container.isConnected) {
					if (observer) observer.disconnect();
					luciContainers.delete(container);
				}
			});
			attachLuciContainer(document.getElementById('maincontent'));
			attachLuciContainer(document.getElementById('modal_overlay'));
		}).observe(document.body, { childList: true });
	}

	mountThemeLegacyIcons(observeLuciContainers, createSvgEl);
	if (typeof mountThemeSkeletons === 'function')
		mountThemeSkeletons(observeLuciContainers);
	initThemePageRuntime(observeLuciContainers, THEME_VER);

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
		setAttrIfChanged(el, 'data-mf-zone', tone);
		if (tone === 'custom') {
			var rgbValue = r + ', ' + g + ', ' + b;
			if (el.style.getPropertyValue('--mf-zone-rgb') !== rgbValue)
				el.style.setProperty('--mf-zone-rgb', rgbValue);
			// Deepen pastel custom RGB slightly for crisp readable foreground text in light mode
			var fgR = Math.max(20, Math.round(r * 0.56));
			var fgG = Math.max(20, Math.round(g * 0.56));
			var fgB = Math.max(20, Math.round(b * 0.56));
			var fgValue = fgR + ', ' + fgG + ', ' + fgB;
			if (el.style.getPropertyValue('--mf-zone-fg-rgb') !== fgValue)
				el.style.setProperty('--mf-zone-fg-rgb', fgValue);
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
		observeLuciContainers(enhanceFirewallUiIn);
	}

	initFirewallUiEnhancer();

	var themeSelects = mountThemeSelects(observeLuciContainers, createSvgEl);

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

		// Smooth reveal when LuCI async JS views (#view) replace initial skeleton/loader
		var viewEl = document.getElementById('view');
		if (viewEl && !reduced && typeof MutationObserver === 'function') {
			var hasRealContent = function(node) {
				if (!node || (typeof findThemeViewLoader === 'function' && findThemeViewLoader(node)))
					return false;
				return !!node.querySelector(':scope > :not(script, style, [hidden])') &&
					!node.querySelector(':is(.mf-view-skeleton, .mf-skel-shell, [data-mf-skel-pending="1"]):not([hidden])');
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
				viewObserver.observe(viewEl, {
					childList: true,
					subtree: true,
					attributes: true,
					attributeFilter: ['data-mf-skel-pending', 'data-mf-skel', 'hidden']
				});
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

			themeSelects.closeAll();
			startProgress();

			var pagePreview = window.mfSkeleton && window.mfSkeleton.previewNavigation
				&& a.closest('#topmenu, #tabmenu, ul.tabs') && window.mfSkeleton.previewNavigation(url.pathname);
			if (pagePreview || supportsVT || reduced || navigating)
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
		var loadPromise = null;
		var pages = ['admin-status-realtime', 'admin-status-realtime-load', 'admin-status-realtime-traffic',
			'admin-status-realtime-wireless', 'admin-status-realtime-connections'];
		function getMediaBase() {
			var scripts = document.getElementsByTagName('script');
			for (var i = scripts.length - 1; i >= 0; i--) {
				var match = (scripts[i].getAttribute('src') || '').match(/^(.*)\/theme\.js(?:[?#].*)?$/);
				if (match) return match[1];
			}
			return '/luci-static/maofan';
		}
		function loadScript(src) {
			return new Promise(function(resolve, reject) {
				var script = document.createElement('script');
				script.src = src;
				script.async = false;
				script.onload = resolve;
				script.onerror = function() {
					script.remove();
					reject(new Error('Unable to load ' + src));
				};
				document.head.appendChild(script);
			});
		}
		function triggerLoad() {
			if (loadPromise) return loadPromise;
			var base = getMediaBase();
			loadPromise = (window.Chart ? Promise.resolve() : loadScript(base + '/vendor/chart.umd.min.js?v=4.4.7'))
				.then(function() { return loadScript(base + '/realtime-charts.js?v=' + THEME_VER); })
				.then(function() { document.removeEventListener('mf:luci-mutations', discover); })
				.catch(function() { loadPromise = null; });
			return loadPromise;
		}
		function discover(event) {
			if (loadPromise) return;
			var records = event.detail.mutations || [];
			var found = records.some(function(record) {
				return Array.from(record.addedNodes || []).some(function(node) {
					return node.nodeType === 1 && ((node.matches && node.matches('svg polyline[id]'))
						|| !!node.querySelector('svg polyline[id]'));
				});
			});
			if (found) triggerLoad();
		}
		document.addEventListener('mf:luci-mutations', discover);
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		var main = document.getElementById('maincontent');
		if (pages.indexOf(page) !== -1 || (main && main.querySelector('svg polyline[id]')))
			triggerLoad();
	}

	initRealtimeChartsLoader();

	mountThemeLiveConnections(observeLuciContainers);
	mountThemeMobileTables(observeLuciContainers);
	mountThemeFormNavigation(observeLuciContainers);
	mountThemeSectionIcons(observeLuciContainers);
	mountThemeActions(observeLuciContainers);

	mountThemeFileUploads(observeLuciContainers, createSvgEl);
	mountThemeLuciModalDismiss(observeLuciContainers);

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
		observeLuciContainers(enhanceProgressBarsIn, function(records, roots) {
			roots.forEach(function(root) {
				var bar = root.closest('.cbi-progressbar');
				if (bar) applyProgressLevel(bar);
				enhanceProgressBarsIn(root);
			});
		});
	}

	initProgressBarLevels();

	mountThemeStatusPages(observeLuciContainers);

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
			var href = sub ? '#' : normalizePath(a.getAttribute('href'));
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
				if (label) {
					setTooltip(a, label, 'right');
					a.setAttribute('data-mf-tooltip-when', 'collapsed-nav');
				}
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
						var childPath = normalizePath(new URL(child.href).pathname);
						var nowPath = normalizePath(location.pathname);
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
					var targetPath = normalizePath(new URL(a.href).pathname);
					var curPath = normalizePath(location.pathname);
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

	mountThemeMenuKeyboard(nav, {
		isTopNav: isTopNav,
		isCollapsed: isCollapsed,
		setBranchOpen: setBranchOpen,
		expandSidebar: function() {
			applySidebar(false);
			try { localStorage.setItem('maofan-sidebar', 'expanded'); } catch (e) {}
		}
	});

	mountMobileMenu(nav, mobile);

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
	document.addEventListener('mf:menu-rebuilt', function(event) {
		if (event.detail.menu !== nav)
			return;
		decorate();
		if (sidebarHeader && window.innerWidth > 800)
			sidebarHeader.scrollTop = event.detail.scrollTop;
	});
}
