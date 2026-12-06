function initThemePageRuntime(observeLuciContainers, version) {
	const mounts = Object.create(null), mounted = Object.create(null), loads = Object.create(null);
	const runtime = {
		normalizeText, setAttrIfChanged, removeAttrIfPresent, setTextIfChanged, setStatusCardCollapsed,
		createSvgEl, createSvgIcon, THEME_ICON_PATHS, formatFileSize, normalizePath, createDragDepth, observeLuciContainers,
		resolvePage() {
			const page = document.body?.getAttribute('data-page') || document.body?.dataset.page || '';
			const m = (window.location?.pathname || '')
				.match(/\/admin\/(system|status)\/(crontab|iptables|nftables|routes|processes|opkg|packages|package-manager)\/?$/);
			return m ? `admin-${m[1]}-${m[2]}` : page;
		},
		registerPage(key, mount) {
			if (mounted[key] || typeof mount !== 'function') return;
			mounts[key] = mount; mounted[key] = true;
			try { mount(observeLuciContainers, createSvgEl); }
			catch (err) { delete mounted[key]; delete mounts[key]; throw err; }
		},
		loadPage() {
			const page = runtime.resolvePage();
			const key = page === 'admin-system-crontab' ? 'crontab'
				: /^admin-status-(iptables|nftables)$/.test(page) ? 'firewall-status'
				: /^admin-status-(routes|processes)$/.test(page) ? 'routes-processes'
				: /^admin-system-(opkg|packages|package-manager)$/.test(page) ? 'package-upload' : null;
			if (!key) return Promise.resolve();
			if (key === 'package-upload' && (!window.L || !window.L.hasViewPermission() || !window.crypto))
				return Promise.resolve();
			if (loads[key]) return loads[key];
			if (mounted[key]) return Promise.resolve();
			let base = '/luci-static/maofan';
			const scripts = document.getElementsByTagName('script');
			for (let i = scripts.length - 1; i >= 0; i--) {
				const m = (scripts[i].getAttribute('src') || '').match(/^(.*)\/theme\.js(?:[?#].*)?$/);
				if (m) { base = m[1]; break; }
			}
			loads[key] = new Promise((resolve, reject) => {
				const s = document.createElement('script');
				s.src = `${base}/pages/${key}.js?v=${version}`;
				s.async = true;
				s.onload = () => mounted[key] ? resolve() : (s.remove(), reject(new Error(`Page bundle did not register: ${key}`)));
				s.onerror = () => { s.remove(); reject(new Error(`Unable to load ${s.src}`)); };
				document.head.appendChild(s);
			}).catch(err => { delete loads[key]; throw err; });
			return loads[key];
		}
	};
	window.__mfThemeRuntime = runtime;
	const discover = () => runtime.loadPage().catch(() => {});
	document.addEventListener('mf:luci-mutations', discover);
	discover();
	return runtime;
}

function mountTheme() {
	const THEME_VER = '1.4.1-r6';
	try {
		if (localStorage.getItem('maofan-menu-ver') !== THEME_VER) {
			sessionStorage.removeItem('luci-session-store');
			localStorage.setItem('maofan-menu-ver', THEME_VER);
		}
	} catch {}

	const root = document.documentElement;
	const collapseBtn = document.getElementById('mf-sidebar-toggle');
	const settingsTrigger = document.getElementById('mf-settings-trigger');
	const nav = document.getElementById('topmenu');
	const mobile = document.getElementById('mf-menu-toggle');
	mountThemeChangelog();
	mountThemeGuide();

	const isTopNav = () => root.getAttribute('data-nav') === 'top' && window.innerWidth > 800;
	const isCollapsed = () => !isTopNav() && root.getAttribute('data-sidebar') === 'collapsed';
	const setSidebarPref = collapsed => { try { localStorage.setItem('maofan-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch {} };

	function applySidebar(collapsed) {
		if (collapsed) {
			root.setAttribute('data-sidebar', 'collapsed');
			nav?.querySelectorAll('.dropdown-menu').forEach(ul => { ul.style.height = ul.style.transition = ''; });
		} else {
			root.removeAttribute('data-sidebar');
		}
		if (collapseBtn) {
			collapseBtn.setAttribute('aria-expanded', String(!collapsed));
			collapseBtn.title = collapsed ? '展开侧边栏' : '折叠侧边栏';
			collapseBtn.setAttribute('aria-label', collapseBtn.title);
		}
	}

	let initCollapsed = false;
	try { initCollapsed = localStorage.getItem('maofan-sidebar') === 'collapsed'; } catch {}
	applySidebar(initCollapsed);
	collapseBtn?.addEventListener('click', () => { const next = !isCollapsed(); applySidebar(next); setSidebarPref(next); });

	settingsTrigger?.addEventListener('click', () => {
		let ev;
		try { ev = new CustomEvent('maofan-open-settings', { cancelable: true }); }
		catch { ev = document.createEvent('Event'); ev.initEvent('maofan-open-settings', true, true); }
		if (window.dispatchEvent(ev))
			window.location.href = (settingsTrigger.getAttribute('data-home-url') || '/cgi-bin/luci/admin/dashboard') + '#settings';
	});

	let scrollLockCount = 0;
	function syncScrollLock() {
		const shouldLock = scrollLockCount > 0 || !!document.body?.classList.contains('modal-overlay-active');
		if (shouldLock === root.classList.contains('mf-scroll-lock')) return;
		if (shouldLock) {
			root.style.setProperty('--mf-scrollbar-comp', `${Math.max(0, window.innerWidth - root.clientWidth)}px`);
			root.classList.add('mf-scroll-lock');
		} else {
			root.classList.remove('mf-scroll-lock');
			root.style.removeProperty('--mf-scrollbar-comp');
		}
	}
	window.mfScrollLock = {
		lock() { scrollLockCount++; syncScrollLock(); },
		unlock() { scrollLockCount = Math.max(0, scrollLockCount - 1); syncScrollLock(); },
		sync: syncScrollLock
	};
	if (document.body && typeof MutationObserver === 'function') {
		new MutationObserver(syncScrollLock).observe(document.body, { attributes: true, attributeFilter: ['class'] });
		syncScrollLock();
	}

	/* Shared LuCI Container Observer (#maincontent + dynamically created #modal_overlay) */
	var luciContainerListeners = [];
	const luciContainers = new Map();
	const pendingLuciRoots = new Set();
	let pendingLuciMutations = [];
	let luciFrame = null;

	function flushLuciMutations() {
		luciFrame = null;
		const roots = [...pendingLuciRoots].filter((r, i, all) => r.isConnected !== false && !all.some(o => o !== r && o.contains(r)));
		const records = pendingLuciMutations;
		pendingLuciRoots.clear();
		pendingLuciMutations = [];
		luciContainerListeners.slice().forEach(l => {
			roots.forEach(l.scan);
			if (l.batch) l.batch(records, roots);
		});
		document.dispatchEvent(new CustomEvent('mf:luci-mutations', { detail: { roots, mutations: records } }));
	}

	function queueLuciMutations(records) {
		for (const rec of records) {
			const target = rec.target.nodeType === 1 ? rec.target : rec.target.parentElement;
			if (!target) continue;
			const ctx = target.closest('.table, table, .cbi-value, .zonebadge, .ifacebox-head, .zone-forwards');
			if (ctx) pendingLuciRoots.add(ctx);
			else if (rec.type !== 'childList' || !rec.addedNodes.length) pendingLuciRoots.add(target);
			for (const n of (rec.addedNodes || [])) pendingLuciRoots.add(n.nodeType === 1 ? n : target);
		}
		pendingLuciMutations.push(...records);
		if (luciFrame === null) luciFrame = requestAnimationFrame(flushLuciMutations);
	}

	function attachLuciContainer(container) {
		if (!container || luciContainers.has(container)) return;
		const obs = typeof MutationObserver === 'function' ? new MutationObserver(queueLuciMutations) : null;
		obs?.observe(container, {
			childList: true, subtree: true, characterData: true,
			attributes: true, attributeFilter: ['src', 'style', 'title', 'data-tab-active', 'data-hide-empty']
		});
		luciContainers.set(container, obs);
		luciContainerListeners.slice().forEach(l => l.scan(container));
	}

	function observeLuciContainers(scan, batch) {
		const listener = { scan, batch };
		luciContainerListeners.push(listener);
		luciContainers.forEach((_, c) => scan(c));
		return () => {
			const idx = luciContainerListeners.indexOf(listener);
			if (idx !== -1) luciContainerListeners.splice(idx, 1);
		};
	}

	attachLuciContainer(document.getElementById('maincontent'));
	attachLuciContainer(document.getElementById('modal_overlay'));
	if (document.body && typeof MutationObserver === 'function') {
		new MutationObserver(() => {
			luciContainers.forEach((obs, c) => {
				if (!c.isConnected) { obs?.disconnect(); luciContainers.delete(c); }
			});
			attachLuciContainer(document.getElementById('maincontent'));
			attachLuciContainer(document.getElementById('modal_overlay'));
		}).observe(document.body, { childList: true });
	}

	mountThemeLegacyIcons(observeLuciContainers, createSvgEl);
	initThemePageRuntime(observeLuciContainers, THEME_VER);

	/* Firewall Zone Badges, Forwarding Arrows & Sortable Drag-Handle Modernizer */
	function parseZoneRgb(el) {
		if (!el?.style) return null;
		const vm = el.style.getPropertyValue('--zone-color-rgb')?.match(/(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
		if (vm) return [+vm[1], +vm[2], +vm[3]];
		const bg = el.style.backgroundColor || (el.getAttribute('style') || '').match(/background(?:-color)?\s*:\s*([^;]+)/i)?.[1]?.trim() || '';
		if (!bg) return null;
		const rgbm = bg.match(/rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i);
		if (rgbm) return [+rgbm[1], +rgbm[2], +rgbm[3]];
		const hexm = bg.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
		if (!hexm) return null;
		const h = hexm[1].length === 3 ? hexm[1].replace(/./g, '$&$&') : hexm[1];
		return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
	}

	function harmonizeZoneElement(el) {
		if (!el || el.nodeType !== 1) return;
		if (el.classList.contains('zonebadge-empty')) { el.setAttribute('data-mf-zone', 'muted'); return; }
		const rgb = parseZoneRgb(el);
		if (!rgb) return;
		const [r, g, b] = rgb;
		const tone = (Math.max(r, g, b) - Math.min(r, g, b)) <= 18 ? 'muted'
			: (g >= r + 35 && g >= b + 35) ? 'ok'
			: (r >= g + 35 && r >= b + 35) ? 'danger' : 'custom';
		setAttrIfChanged(el, 'data-mf-zone', tone);
		if (tone === 'custom') {
			const rgbVal = `${r}, ${g}, ${b}`;
			const fgVal = rgb.map(c => Math.max(20, Math.round(c * 0.56))).join(', ');
			if (el.style.getPropertyValue('--mf-zone-rgb') !== rgbVal) el.style.setProperty('--mf-zone-rgb', rgbVal);
			if (el.style.getPropertyValue('--mf-zone-fg-rgb') !== fgVal) el.style.setProperty('--mf-zone-fg-rgb', fgVal);
		}
	}

	function upgradeZoneArrow(span) {
		if (!span || span.nodeType !== 1 || span.dataset.mfArrow) return;
		if (!/^(?:⇒|=>|→|->)$/.test((span.textContent || '').trim())) return;
		span.dataset.mfArrow = '1';
		span.classList.add('mf-zone-arrow');
		span.setAttribute('aria-label', '转发至');
		span.textContent = '';
		span.appendChild(createSvgIcon(['M5 12h14', 'M13 6l6 6-6 6'], {
			viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-zone-arrow-svg'
		}));
	}

	function upgradeDragHandle(handle) {
		if (!handle || handle.nodeType !== 1 || handle.dataset.mfGrip) return;
		handle.dataset.mfGrip = '1';
		handle.classList.add('mf-drag-handle');
		if (!handle.getAttribute('title')) handle.setAttribute('title', '拖拽排序');
		const svg = createSvgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-grip-svg' });
		for (const cy of [6, 12, 18])
			for (const cx of [9, 15])
				svg.appendChild(createSvgEl('circle', { cx, cy, r: 1.45, fill: 'currentColor', stroke: 'none' }));
		handle.textContent = '';
		handle.appendChild(svg);
	}

	observeLuciContainers(c => {
		if (!c || c.nodeType !== 1) return;
		if (c.classList?.contains('zonebadge') || c.classList?.contains('ifacebox-head')) harmonizeZoneElement(c);
		if (c.classList?.contains('drag-handle')) upgradeDragHandle(c);
		c.querySelectorAll('.zonebadge, .ifacebox-head[style]').forEach(harmonizeZoneElement);
		c.querySelectorAll('.zone-forwards > span').forEach(upgradeZoneArrow);
		c.querySelectorAll('.drag-handle').forEach(upgradeDragHandle);
	});

	const themeSelects = mountThemeSelects(observeLuciContainers, createSvgEl);

	/* Smooth Page Navigation Transitions (View Transitions + Fallback + Progress Bar) */
	(() => {
		const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
		const supportsVT = ('onpageswap' in window) && !!window.CSS?.supports?.('view-transition-name: mf-header');
		let progressWrap = null, progressGuard = null, navigating = false;

		function onceAnim(target, cls, host) {
			let done = false;
			const clear = () => { if (!done) { done = true; (host || target).classList.remove(cls); } };
			target?.addEventListener('animationend', clear, { once: true });
			setTimeout(clear, 320);
		}
		function resetProgress() {
			navigating = false;
			clearTimeout(progressGuard); progressGuard = null;
			root.classList.remove('mf-page-leaving');
			progressWrap?.classList.remove('is-active', 'is-done');
		}
		function startProgress() {
			if (!progressWrap) {
				progressWrap = mfEl('div', 'mf-page-progress', null, { 'aria-hidden': 'true' }, [mfEl('div', 'mf-page-progress-bar')]);
				document.body?.appendChild(progressWrap);
			}
			clearTimeout(progressGuard);
			progressWrap.classList.remove('is-done', 'is-active');
			void progressWrap.offsetWidth;
			progressWrap.classList.add('is-active');
			progressGuard = setTimeout(resetProgress, 8000);
		}

		if (!supportsVT && !reduced) {
			root.classList.add('mf-page-entering');
			onceAnim(document.getElementById('maincontent'), 'mf-page-entering', root);
		}

		const viewEl = document.getElementById('view');
		if (viewEl && !reduced && typeof MutationObserver === 'function') {
			const hasReal = () => [...viewEl.children].some(ch => !ch.classList.contains('spinning'));
			if (!hasReal()) {
				const vo = new MutationObserver(() => {
					if (!hasReal()) return;
					vo.disconnect();
					viewEl.classList.add('mf-view-enter');
					onceAnim(viewEl, 'mf-view-enter');
				});
				vo.observe(viewEl, { childList: true });
			}
		}

		document.addEventListener('click', ev => {
			if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
			const a = ev.target?.closest?.('a[href]');
			if (!a) return;
			const raw = a.getAttribute('href') || '';
			if (!raw || raw[0] === '#' || /^(?:javascript|mailto|tel):/i.test(raw)
				|| a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
			let url;
			try { url = new URL(a.href, window.location.href); } catch { return; }
			if (url.origin !== window.location.origin
				|| (url.pathname === window.location.pathname && url.search === window.location.search)
				|| /\.(?:bin|img|gz|tar|ipk|zip|tgz|conf|log)$/i.test(url.pathname)) return;
			try {
				const hdr = document.querySelector('body > header');
				if (hdr && window.innerWidth > 800) sessionStorage.setItem('mf-sidebar-scroll', String(Math.round(hdr.scrollTop)));
			} catch {}
			themeSelects.closeAll();
			startProgress();
			if (supportsVT || reduced || navigating) return;
			navigating = true;
			ev.preventDefault();
			root.classList.add('mf-page-leaving');
			setTimeout(() => { window.location.href = url.href; }, 110);
		}, false);
		window.addEventListener('pageshow', resetProgress);
	})();

	/* Lazy-load Chart.js + Realtime Graph Enhancer on LuCI Realtime Graph Pages */
	function initRealtimeChartsLoader() {
		let loadPromise = null;
		const pages = ['admin-status-realtime', 'admin-status-realtime-load', 'admin-status-realtime-traffic',
			'admin-status-realtime-wireless', 'admin-status-realtime-connections'];
		function getMediaBase() {
			const scripts = document.getElementsByTagName('script');
			for (let i = scripts.length - 1; i >= 0; i--) {
				const m = (scripts[i].getAttribute('src') || '').match(/^(.*)\/theme\.js(?:[?#].*)?$/);
				if (m) return m[1];
			}
			return '/luci-static/maofan';
		}
		function loadScript(src) {
			return new Promise((resolve, reject) => {
				const s = document.createElement('script');
				s.src = src; s.async = false; s.onload = resolve;
				s.onerror = () => { s.remove(); reject(new Error(`Unable to load ${src}`)); };
				document.head.appendChild(s);
			});
		}
		function triggerLoad() {
			if (loadPromise) return loadPromise;
			const base = getMediaBase();
			loadPromise = (window.Chart ? Promise.resolve() : loadScript(`${base}/vendor/chart.umd.min.js?v=4.4.7`))
				.then(() => loadScript(`${base}/realtime-charts.js?v=${THEME_VER}`))
				.then(() => document.removeEventListener('mf:luci-mutations', discover))
				.catch(() => { loadPromise = null; });
			return loadPromise;
		}
		function discover(ev) {
			if (loadPromise) return;
			const found = (ev.detail.mutations || []).some(rec =>
				Array.from(rec.addedNodes || []).some(n =>
					n.nodeType === 1 && ((n.matches && n.matches('svg polyline[id]')) || !!n.querySelector('svg polyline[id]'))));
			if (found) triggerLoad();
		}
		document.addEventListener('mf:luci-mutations', discover);
		const page = document.body?.getAttribute('data-page') || '';
		if (pages.includes(page) || document.getElementById('maincontent')?.querySelector('svg polyline[id]')) triggerLoad();
	}

	initRealtimeChartsLoader();
	mountThemeMobileTables(observeLuciContainers);
	mountThemeFileUploads(observeLuciContainers, createSvgEl);
	mountThemeLuciModalDismiss(observeLuciContainers);

	/* Semantic Progress Bar Levels (cbi-progressbar: ok / warn / danger) */
	function applyProgressLevel(bar) {
		if (!bar?.classList?.contains('cbi-progressbar')) return;
		const inner = [...(bar.children || [])].find(c => c.tagName === 'DIV');
		const m = String(inner?.style?.width || '').match(/(\d+(?:\.\d+)?)\s*%/)
			|| String(bar.getAttribute('title') || '').match(/(\d+(?:\.\d+)?)\s*%/);
		const pct = m ? parseFloat(m[1]) : null;
		setAttrIfChanged(bar, 'data-mf-level', pct !== null && pct >= 90 ? 'danger' : (pct !== null && pct >= 75 ? 'warn' : 'ok'));
	}
	function enhanceProgressBarsIn(c) {
		if (!c || c.nodeType !== 1) return;
		applyProgressLevel(c);
		c.querySelectorAll?.('.cbi-progressbar').forEach(applyProgressLevel);
	}
	observeLuciContainers(enhanceProgressBarsIn, (_, roots) => {
		roots.forEach(r => { applyProgressLevel(r.closest('.cbi-progressbar')); enhanceProgressBarsIn(r); });
	});

	mountThemeStatusPages(observeLuciContainers);
	if (!nav) return;

	const icons = {
		home: 'M3 10l9-7 9 7M5 9v12h14V9M9 21v-7h6v7', status: 'M3 12h4l3-7 4 14 3-7h4',
		system: 'M5 4h14v5H5zM5 15h14v5H5zM8 6.5h.1M8 17.5h.1', services: 'M12 3l3 5 6 1-4 5 1 7-6-3-6 3 1-7-4-5 6-1z',
		network: 'M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3',
		nas: 'M4 3h16v18H4zM4 9h16M4 15h16M8 6h.1M8 12h.1M8 18h.1',
		vpn: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM9 12l2 2 4-4', store: 'M3 8h18l-2 5H5zM5 13v8h14v-8M7 3h10l4 5',
		logout: 'M9 4H4v16h5M10 12h11M17 8l4 4-4 4', generic: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'
	};
	const labelIcons = { 总览: 'home', 主页: 'home', 状态: 'status', 系统: 'system', 服务: 'services', 网络: 'network', NAS: 'nas', VPN: 'vpn', iStore: 'store', 退出: 'logout' };
	const direct = (li, tag) => [...li.children].find(n => n.tagName === tag);

	function identifyLabel(a, label) {
		if (labelIcons[label]) return labelIcons[label];
		const href = a.getAttribute('href') || '';
		if (/logout/.test(href)) return 'logout';
		if (/maofan|dashboard/.test(href)) return 'home';
		return ['status', 'system', 'services', 'network', 'nas', 'vpn', 'store'].find(k => href.includes('/' + k)) || 'generic';
	}

	function dedupeTopMenu() {
		let topItems = [...nav.children].filter(n => n.tagName === 'LI');
		if (topItems.length < 2) return;
		if (nav.getAttribute('data-mf-ssr') === '1' && nav.getAttribute('data-mf-rebuilt') !== '1'
			&& topItems.some(li => li.getAttribute('data-mf-ssr-item') === '1')) {
			topItems.forEach(li => { if (li.getAttribute('data-mf-ssr-item') !== '1' && li.parentNode === nav) nav.removeChild(li); });
			topItems = [...nav.children].filter(n => n.tagName === 'LI');
		}
		const seen = new Set();
		for (const li of topItems) {
			const a = direct(li, 'A');
			if (!a) continue;
			const lbl = (a.querySelector('.mf-nav-label') || a).textContent.replace(/&darr;|↓/g, '').replace(/\s+/g, ' ').trim();
			if (!lbl) continue;
			const key = (direct(li, 'UL') ? 'B:' : `L:${normalizePath(a.getAttribute('href'))}:`) + lbl;
			if (seen.has(key)) { if (li.parentNode === nav) nav.removeChild(li); }
			else seen.add(key);
		}
	}

	function decorate() {
		dedupeTopMenu();
		const curPath = normalizePath(location.pathname);
		nav.querySelectorAll('li').forEach((li, idx) => {
			const a = direct(li, 'A'), list = direct(li, 'UL');
			if (!a || a.dataset.mfNav) return;
			a.dataset.mfNav = '1';
			const label = a.textContent.replace(/&darr;|↓/g, '').trim();
			a.textContent = '';
			if (li.parentElement === nav) {
				a.appendChild(createSvgIcon(icons[identifyLabel(a, label)] || icons.generic, {
					viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-nav-icon'
				}));
				if (label) a.setAttribute('title', label);
			}
			a.appendChild(mfEl('span', 'mf-nav-label', label));
			if (list) {
				li.classList.add('mf-branch');
				list.id = list.id || `mf-submenu-${idx}`;
				a.setAttribute('role', 'button');
				a.setAttribute('aria-controls', list.id);
				a.appendChild(mfEl('span', 'mf-nav-chevron', '›', { 'aria-hidden': 'true' }));
				const current = [...list.querySelectorAll('a[href]')].some(ch => {
					try { const p = normalizePath(new URL(ch.href).pathname); return p === curPath || (p && curPath.startsWith(p + '/')); }
					catch { return false; }
				});
				const autoOpen = current && !isTopNav();
				li.classList.toggle('mf-current-branch', current);
				li.classList.toggle('mf-open', autoOpen);
				a.setAttribute('aria-expanded', String(autoOpen));
			} else {
				try {
					const target = normalizePath(new URL(a.href).pathname);
					const isHomeRoot = /\/dashboard$/.test(target) && (curPath === '' || /\/cgi-bin\/luci(\/admin)?$/.test(curPath));
					if (target === curPath || isHomeRoot || (target && curPath.startsWith(target + '/'))) {
						li.classList.add('mf-current');
						a.setAttribute('aria-current', 'page');
					}
				} catch {}
			}
		});
	}

	function setBranchOpen(li, open, animate) {
		const link = direct(li, 'A'), list = direct(li, 'UL');
		if (link && li.classList.contains('mf-branch')) link.setAttribute('aria-expanded', String(!!open));
		if (!list) { li.classList.toggle('mf-open', !!open); return; }
		const clearAnim = () => {
			clearTimeout(list._mfAnimTimer); list._mfAnimTimer = null;
			if (list._mfAnimEnd) { list.removeEventListener('transitionend', list._mfAnimEnd); list._mfAnimEnd = null; }
		};
		clearAnim();
		if (!animate || isTopNav() || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
			list.style.transition = list.style.height = '';
			li.classList.toggle('mf-open', !!open);
			return;
		}
		const isOpen = li.classList.contains('mf-open'), curH = list.getBoundingClientRect().height;
		if ((open && isOpen && !list.style.height) || (!open && !isOpen && curH === 0)) {
			if (!open) list.style.transition = list.style.height = '';
			return;
		}
		list.style.transition = 'none';
		let targetH = 0;
		if (open) { list.style.height = 'auto'; targetH = list.scrollHeight; }
		list.style.height = `${curH}px`;
		void list.offsetHeight;
		list.style.transition = '';
		li.classList.toggle('mf-open', !!open);
		list.style.height = `${targetH}px`;

		const onEnd = ev => {
			if (ev && (ev.target !== list || (ev.propertyName && ev.propertyName !== 'height'))) return;
			clearAnim();
			if (li.classList.contains('mf-open') === !!open) list.style.height = '';
		};
		list._mfAnimEnd = onEnd;
		list.addEventListener('transitionend', onEnd);
		list._mfAnimTimer = setTimeout(onEnd, 280);
	}

	nav.addEventListener('click', ev => {
		const a = ev.target.closest('a');
		if (!a || !nav.contains(a)) return;
		const li = a.parentElement;
		if (!li.classList.contains('mf-branch')) return;
		ev.preventDefault(); ev.stopImmediatePropagation();
		const expanding = isCollapsed() && window.innerWidth > 800;
		if (expanding) { applySidebar(false); setSidebarPref(false); }
		const open = expanding || !li.classList.contains('mf-open');
		for (const sib of li.parentElement.children)
			if (sib !== li && sib.classList.contains('mf-branch')) setBranchOpen(sib, false, !expanding);
		setBranchOpen(li, open, true);
	}, true);

	document.addEventListener('click', ev => {
		if (isTopNav() && !nav.contains(ev.target))
			nav.querySelectorAll('li.mf-branch.mf-open').forEach(b => setBranchOpen(b, false, true));
	});

	mountThemeMenuKeyboard(nav, { isTopNav, isCollapsed, setBranchOpen, expandSidebar: () => { applySidebar(false); setSidebarPref(false); } });
	mountMobileMenu(nav, mobile);

	const sidebarHeader = document.querySelector('body > header');
	if (sidebarHeader) {
		const saveScroll = () => { try { if (window.innerWidth > 800) sessionStorage.setItem('mf-sidebar-scroll', String(Math.round(sidebarHeader.scrollTop))); } catch {} };
		let scrollTimer = null;
		sidebarHeader.addEventListener('scroll', () => {
			if (!scrollTimer) scrollTimer = setTimeout(() => { scrollTimer = null; saveScroll(); }, 120);
		}, { passive: true });
		window.addEventListener('pagehide', saveScroll);
	}

	decorate();
	document.addEventListener('mf:menu-rebuilt', ev => {
		if (ev.detail.menu !== nav) return;
		decorate();
		if (sidebarHeader && window.innerWidth > 800) sidebarHeader.scrollTop = ev.detail.scrollTop;
	});
}
