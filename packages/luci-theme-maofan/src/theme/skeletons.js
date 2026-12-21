/* ============================================================================
 * Page-Adapted Skeleton Loading Engine
 * Upgrades LuCI #view loaders & async section placeholders into geometry-matched skeletons
 * ============================================================================ */
function isThemeSkeletonLoader(el) {
	return el && el.nodeType === 1 && !el.firstElementChild &&
		el.matches('div.spinning, p.spinning') &&
		!el.matches('.btn, .cbi-button, .cbi-dropdown, .alert-message, [role="alert"], [role="button"], [hidden]');
}

function findThemeViewLoader(view) {
	var loader = null;
	for (var i = 0; i < view.children.length; i++) {
		var child = view.children[i];
		if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE')
			continue;
		if (loader || !isThemeSkeletonLoader(child))
			return null;
		loader = child;
	}
	return loader;
}

function mountThemeSkeletons(observeLuciContainers) {
	function mk(tag, cls, children) {
		var node = document.createElement(tag);
		if (cls)
			node.className = cls;
		if (Array.isArray(children)) {
			for (var i = 0; i < children.length; i++) {
				if (children[i])
					node.appendChild(children[i]);
			}
		}
		return node;
	}

	function bar(cls, w, h) {
		var node = mk('span', 'mf-skel-bar' + (cls ? (' ' + cls) : ''));
		if (w)
			node.style.width = w;
		if (h)
			node.style.height = h;
		return node;
	}

	function card(children, extraCls) {
		return mk('div', 'mf-page-skel-card' + (extraCls ? (' ' + extraCls) : ''), children);
	}

	function pageHead(rightItems, subLine) {
		var left = mk('div', 'mf-skel-head-left', [bar('mf-skel-h2')]);
		var head = mk('div', 'mf-skel-head', rightItems && rightItems.length
			? [left, mk('div', 'mf-skel-head-right', rightItems)]
			: [left]);
		if (!subLine)
			return [head];
		return [head, bar('mf-skel-sub')];
	}

	function tabStrip(count) {
		var items = [];
		for (var i = 0; i < count; i++)
			items.push(bar('mf-skel-tab' + (i === 0 ? ' is-wide' : '')));
		return mk('div', 'mf-skel-tabs', items);
	}

	function kvRows(count) {
		var widths = [
			['68%', '56%'], ['76%', '44%'], ['60%', '72%'],
			['82%', '48%'], ['64%', '66%'], ['72%', '52%']
		];
		var list = mk('div', 'mf-skel-kv-list');
		for (var i = 0; i < count; i++) {
			var pair = widths[i % widths.length];
			list.appendChild(mk('div', 'mf-skel-kv-row', [
				bar('mf-skel-kv-k', pair[0]),
				bar('mf-skel-kv-v', pair[1])
			]));
		}
		return list;
	}

	function ringGrid(count) {
		var grid = mk('div', 'mf-skel-ring-grid');
		for (var i = 0; i < count; i++) {
			grid.appendChild(mk('div', 'mf-skel-ring-card', [
				mk('span', 'mf-skel-ring'),
				mk('div', 'mf-skel-ring-meta', [
					bar('', '64%', '13px'),
					bar('', '84%', '11px'),
					bar('', '48%', '10px')
				])
			]));
		}
		return grid;
	}

	function tableRows(count, withHeader) {
		var widths = [
			['74%', '56%', '68%'], ['62%', '68%', '52%'], ['80%', '48%', '74%'],
			['68%', '62%', '58%'], ['76%', '52%', '64%'], ['58%', '70%', '60%']
		];
		var wrap = mk('div', 'mf-skel-table');
		if (withHeader) {
			wrap.appendChild(mk('div', 'mf-skel-tr is-head', [
				bar('mf-skel-td', '46%'),
				bar('mf-skel-td', '42%'),
				bar('mf-skel-td', '50%'),
				bar('mf-skel-td', '52px')
			]));
		}
		for (var i = 0; i < count; i++) {
			var rowW = widths[i % widths.length];
			wrap.appendChild(mk('div', 'mf-skel-tr', [
				bar('mf-skel-td', rowW[0]),
				bar('mf-skel-td', rowW[1]),
				bar('mf-skel-td', rowW[2]),
				bar('mf-skel-badge')
			]));
		}
		return wrap;
	}

	function actionFooter(count) {
		var items = [];
		for (var i = 0; i < count; i++)
			items.push(bar('mf-skel-btn-md'));
		return mk('div', 'mf-skel-actions', items);
	}

	function normalizePageKey(rawPage, rawPath) {
		var page = String(rawPage || '').trim().toLowerCase();
		if (page && page !== 'admin')
			return page;
		var path = String(rawPath || '').toLowerCase();
		var m = path.match(/\/admin(?:\/([^?#]+))?/);
		if (m) {
			var segs = (m[1] || '').replace(/\/+$/, '').split('/').filter(Boolean);
			if (segs.length)
				return 'admin-' + segs.join('-');
			return 'admin';
		}
		return page;
	}

	function resolveLayout(rawPage, rawPath) {
		var page = normalizePageKey(
			rawPage != null ? rawPage : ((document.body && document.body.getAttribute('data-page')) || ''),
			rawPath != null ? rawPath : ((typeof window !== 'undefined' && window.location && window.location.pathname) || '')
		);
		if (!page || page === 'admin' || page === 'admin-dashboard' || page.indexOf('admin-dashboard-') === 0) {
			// Treat bare admin root as dashboard when dashboard menu item is active or present
			if (page === 'admin-dashboard' || page.indexOf('admin-dashboard-') === 0)
				return 'dashboard';
			if (typeof document !== 'undefined') {
				var curDash = document.querySelector('#topmenu li.mf-current a[href*="/dashboard"]');
				if (curDash)
					return 'dashboard';
			}
			if (page === 'admin')
				return 'status-overview';
			return 'form-settings';
		}
		if (page === 'admin-status-connections_graph' || page.indexOf('connections_graph') !== -1)
			return 'connections-graph';
		if (page === 'admin-status-overview')
			return 'status-overview';
		if (/^admin-status-realtime/.test(page) || /^admin-statistics-graphs/.test(page) || page === 'admin-status-channel_analysis')
			return 'realtime';
		if (/^admin-status-(?:syslog|dmesg|logs)/.test(page))
			return 'logs';
		if (/^admin-status-(?:routes|processes|iptables|nftables)/.test(page))
			return 'filter-table';
		if (/^admin-system-(?:opkg|packages|package-manager)/.test(page))
			return 'packages';
		if (page === 'admin-network-network' || page === 'admin-network-wireless')
			return 'network-cards';
		if (page === 'admin-system-crontab')
			return 'crontab';
		if (page === 'admin-network-diagnostics')
			return 'diagnostics';
		if (/^admin-network-(?:firewall|dhcp|routes|hosts|switch)/.test(page)
			|| /^admin-system-(?:startup|mounts|fstab|leds)/.test(page)
			|| page === 'admin-status-wireguard')
			return 'table-list';
		return 'form-settings';
	}

	function buildDashboard() {
		var kpis = mk('div', 'mf-skel-kpi-grid');
		for (var i = 0; i < 4; i++) {
			kpis.appendChild(mk('div', 'mf-skel-kpi', [
				bar('mf-skel-kpi-lbl'),
				bar('mf-skel-kpi-val'),
				bar('mf-skel-kpi-sub')
			]));
		}
		var mid = mk('div', 'mf-skel-mid-grid', [
			card([bar('mf-skel-kpi-lbl'), bar('mf-skel-chart-box')]),
			card([
				bar('mf-skel-kpi-lbl'),
				bar('', '100%', '20px'),
				bar('', '92%', '20px'),
				bar('', '96%', '20px'),
				bar('', '84%', '20px')
			])
		]);
		var clients = card([
			mk('div', 'mf-skel-head', [
				bar('mf-skel-h3'),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-badge'), bar('mf-skel-btn-sm')])
			]),
			tableRows(3, true)
		]);
		return mk('div', 'mf-page-skel', [
			mk('div', 'mf-skel-head', [
				bar('mf-skel-h2'),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')])
			]),
			bar('mf-skel-banner-bar'),
			kpis,
			mid,
			clients
		]);
	}

	function buildConnectionsGraph() {
		var chips = mk('div', 'mf-skel-chips-row');
		for (var i = 0; i < 5; i++)
			chips.appendChild(bar('mf-skel-chip'));
		var leftCol = mk('div', 'mf-skel-cg-col');
		var rightCol = mk('div', 'mf-skel-cg-col');
		var flowCol = mk('div', 'mf-skel-cg-links');
		for (var s = 0; s < 4; s++) {
			leftCol.appendChild(mk('div', 'mf-skel-cg-node', [
				bar('', '72%', '13px'),
				bar('', '48%', '10px')
			]));
		}
		for (var t = 0; t < 5; t++) {
			rightCol.appendChild(mk('div', 'mf-skel-cg-node', [
				bar('', '78%', '13px'),
				bar('', '54%', '10px')
			]));
		}
		var flowWidths = ['100%', '88%', '96%', '84%', '92%'];
		for (var f = 0; f < 5; f++)
			flowCol.appendChild(bar('mf-skel-cg-flow', flowWidths[f]));
		return mk('div', 'mf-page-skel', [
			mk('div', 'mf-skel-head', [
				mk('div', 'mf-skel-head-left', [bar('mf-skel-h2'), bar('mf-skel-badge'), bar('mf-skel-badge')]),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')])
			]),
			card([
				chips,
				mk('div', 'mf-skel-filter-row', [
					mk('div', 'mf-skel-pills', [bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')]),
					bar('mf-skel-search')
				])
			], 'mf-skel-filter-card'),
			card([
				mk('div', 'mf-skel-cg-stage', [leftCol, flowCol, rightCol])
			])
		]);
	}

	function buildStatusOverview() {
		var netCards = mk('div', 'mf-skel-dual-grid', [
			mk('div', 'mf-skel-mini-card', [bar('', '44%', '14px'), bar('', '78%', '12px'), bar('', '62%', '12px')]),
			mk('div', 'mf-skel-mini-card', [bar('', '40%', '14px'), bar('', '72%', '12px'), bar('', '58%', '12px')])
		]);
		return mk('div', 'mf-page-skel', pageHead().concat([
			card([bar('mf-skel-h3'), kvRows(5)]),
			card([bar('mf-skel-h3'), ringGrid(4)]),
			card([bar('mf-skel-h3'), netCards]),
			card([bar('mf-skel-h3'), tableRows(3, true)])
		]));
	}

	function buildRealtime() {
		var heights = ['34%', '52%', '46%', '68%', '58%', '76%', '62%', '48%', '72%', '82%', '54%', '64%'];
		var plot = mk('div', 'mf-skel-rt-plot');
		for (var i = 0; i < heights.length; i++)
			plot.appendChild(bar('mf-skel-rt-col', '', heights[i]));
		var stage = mk('div', 'mf-skel-rt-stage', [
			mk('div', 'mf-skel-head', [
				mk('div', 'mf-skel-pills', [bar('mf-skel-badge'), bar('mf-skel-badge'), bar('mf-skel-badge')]),
				bar('mf-skel-badge')
			]),
			plot
		]);
		return mk('div', 'mf-page-skel', pageHead().concat([
			tabStrip(4),
			stage,
			card([tableRows(3, false)])
		]));
	}

	function buildLogs() {
		var lineWidths = ['84%', '66%', '92%', '74%', '58%', '88%', '79%', '62%', '90%', '70%', '52%', '82%'];
		var lines = [];
		for (var i = 0; i < lineWidths.length; i++)
			lines.push(bar('mf-skel-log-line', lineWidths[i]));
		var terminal = card([
			mk('div', 'mf-skel-log-bar', [
				bar('mf-skel-search'),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-badge'), bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')])
			]),
			mk('div', 'mf-skel-log-body', lines)
		], 'mf-skel-log-card');
		return mk('div', 'mf-page-skel', pageHead().concat([terminal]));
	}

	function buildFilterTable() {
		var controls = card([
			mk('div', 'mf-skel-filter-row', [
				bar('mf-skel-search'),
				mk('div', 'mf-skel-pills', [bar('mf-skel-badge'), bar('mf-skel-badge'), bar('mf-skel-badge'), bar('mf-skel-btn-sm')])
			])
		], 'mf-skel-filter-card');
		var sec1 = card([
			mk('div', 'mf-skel-head', [bar('mf-skel-h3'), bar('mf-skel-badge')]),
			tableRows(5, true)
		]);
		var sec2 = card([
			mk('div', 'mf-skel-head', [bar('mf-skel-h3'), bar('mf-skel-badge')]),
			tableRows(3, true)
		]);
		return mk('div', 'mf-page-skel', pageHead().concat([controls, sec1, sec2]));
	}

	function buildPackages() {
		var topCard = card([
			mk('div', 'mf-skel-head', [bar('mf-skel-h3'), bar('mf-skel-badge')]),
			bar('mf-skel-pkg-prog'),
			mk('div', 'mf-skel-filter-row', [
				bar('mf-skel-search'),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-btn-md'), bar('mf-skel-btn-md')])
			])
		]);
		return mk('div', 'mf-page-skel', pageHead().concat([
			topCard,
			tabStrip(3),
			card([tableRows(6, true)])
		]));
	}

	function buildNetworkCards() {
		var rows = [];
		for (var i = 0; i < 3; i++) {
			rows.push(mk('div', 'mf-skel-net-row', [
				mk('div', 'mf-skel-ifacebox', [bar('', '58%', '14px'), bar('', '82%', '11px')]),
				mk('div', 'mf-skel-net-meta', [bar('', '74%', '13px'), bar('', '56%', '12px'), bar('', '64%', '11px')]),
				mk('div', 'mf-skel-net-actions', [bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')])
			]));
		}
		return mk('div', 'mf-page-skel', pageHead().concat([
			tabStrip(3),
			card(rows),
			actionFooter(2)
		]));
	}

	function buildCrontab() {
		var rows = [];
		var cmdWidths = ['72%', '84%', '62%', '76%'];
		for (var i = 0; i < 4; i++) {
			rows.push(mk('div', 'mf-skel-cron-row', [
				bar('mf-skel-toggle'),
				bar('mf-skel-badge', '112px'),
				bar('', cmdWidths[i], '14px'),
				mk('div', 'mf-skel-head-right', [bar('mf-skel-btn-sm', '56px'), bar('mf-skel-btn-sm', '56px')])
			]));
		}
		return mk('div', 'mf-page-skel', pageHead([bar('mf-skel-btn-md')]).concat([
			card([
				mk('div', 'mf-skel-filter-row', [
					tabStrip(2),
					bar('mf-skel-search')
				])
			], 'mf-skel-filter-card'),
			card(rows),
			actionFooter(2)
		]));
	}

	function buildDiagnostics() {
		var cols = [];
		for (var i = 0; i < 3; i++) {
			cols.push(card([
				bar('mf-skel-h3', '92px'),
				bar('mf-skel-form-control', '100%'),
				bar('mf-skel-btn-md')
			]));
		}
		return mk('div', 'mf-page-skel', pageHead().concat([
			mk('div', 'mf-skel-diag-grid', cols),
			card([
				bar('mf-skel-log-line', '74%'),
				bar('mf-skel-log-line', '60%'),
				bar('mf-skel-log-line', '82%')
			])
		]));
	}

	function buildTableList() {
		return mk('div', 'mf-page-skel', pageHead(null, true).concat([
			tabStrip(4),
			card([
				bar('mf-skel-h3'),
				tableRows(5, true)
			]),
			actionFooter(3)
		]));
	}

	function buildFormSettings() {
		var rows = [];
		var ctrlWidths = ['360px', '280px', '320px', '240px', '340px', '260px'];
		var lblWidths = ['74%', '62%', '80%', '68%', '72%', '58%'];
		for (var i = 0; i < 6; i++) {
			rows.push(mk('div', 'mf-skel-form-row', [
				bar('mf-skel-form-label', lblWidths[i]),
				bar('mf-skel-form-control', 'min(' + ctrlWidths[i] + ', 100%)')
			]));
		}
		return mk('div', 'mf-page-skel', pageHead(null, true).concat([
			tabStrip(3),
			card(rows),
			actionFooter(3)
		]));
	}

	var VIEW_BUILDERS = {
		dashboard: buildDashboard,
		'connections-graph': buildConnectionsGraph,
		'status-overview': buildStatusOverview,
		realtime: buildRealtime,
		logs: buildLogs,
		'filter-table': buildFilterTable,
		packages: buildPackages,
		'network-cards': buildNetworkCards,
		crontab: buildCrontab,
		diagnostics: buildDiagnostics,
		'table-list': buildTableList,
		'form-settings': buildFormSettings
	};

	function renderViewSkeleton(layout, labelText) {
		var key = VIEW_BUILDERS[layout] ? layout : 'form-settings';
		var frag = document.createDocumentFragment();
		var sr = document.createElement('span');
		sr.className = 'mf-sr-only';
		sr.textContent = labelText || '正在加载视图…';
		frag.appendChild(sr);
		var body = VIEW_BUILDERS[key]();
		body.setAttribute('aria-hidden', 'true');
		frag.appendChild(body);
		return frag;
	}

	function renderSectionSkeleton(kind, labelText) {
		var frag = document.createDocumentFragment();
		var sr = document.createElement('span');
		sr.className = 'mf-sr-only';
		sr.textContent = labelText || '正在读取数据…';
		frag.appendChild(sr);
		var wrap = mk('div', 'mf-page-skel');
		wrap.setAttribute('aria-hidden', 'true');
		if (kind === 'rings') {
			wrap.appendChild(ringGrid(3));
		} else if (kind === 'table') {
			wrap.appendChild(tableRows(3, true));
		} else if (kind === 'cards') {
			wrap.appendChild(mk('div', 'mf-skel-dual-grid', [
				mk('div', 'mf-skel-mini-card', [bar('', '46%', '14px'), bar('', '76%', '12px'), bar('', '60%', '12px')]),
				mk('div', 'mf-skel-mini-card', [bar('', '42%', '14px'), bar('', '70%', '12px'), bar('', '54%', '12px')])
			]));
		} else if (kind === 'chart') {
			wrap.appendChild(bar('mf-skel-chart-box'));
		} else if (kind === 'logs') {
			wrap.appendChild(bar('mf-skel-log-line', '86%'));
			wrap.appendChild(bar('mf-skel-log-line', '68%'));
			wrap.appendChild(bar('mf-skel-log-line', '78%'));
		} else {
			wrap.appendChild(kvRows(3));
		}
		frag.appendChild(wrap);
		return frag;
	}

	function inferSectionKind(loaderEl) {
		var layout = resolveLayout();
		if (layout === 'realtime')
			return 'chart';
		if (layout === 'logs')
			return 'logs';
		var section = loaderEl.closest && loaderEl.closest('.cbi-section, [data-include]');
		var heading = section && section.querySelector('h3, h4, legend');
		var text = heading ? (heading.textContent || '').trim().toLowerCase() : '';
		if (/(?:内存|memory|存储|storage|磁盘|disk)/.test(text))
			return 'rings';
		if (/(?:租约|lease|关联|station|已连接|客户端|client|路由|route|进程|process|连接|connection|规则|rule|软件包|package)/.test(text))
			return 'table';
		if (/(?:网络|network|无线|wireless|接口|interface)/.test(text))
			return 'cards';
		if (layout === 'table-list' || layout === 'filter-table' || layout === 'packages')
			return 'table';
		if (layout === 'network-cards')
			return 'cards';
		return 'kv';
	}

	function isEligibleSectionLoader(el) {
		if (!isThemeSkeletonLoader(el))
			return false;
		if (el.getAttribute('data-mf-skel') || el.getAttribute('data-mf-sec-skel'))
			return false;
		if (el.closest && el.closest('#modal_overlay, .modal, dialog, .cbi-value-field, .ifacebox, .mf-view-skeleton, .mf-sec-skeleton'))
			return false;
		var parent = el.parentElement;
		if (!parent || parent.id === 'view')
			return false;
		return !!(parent.classList.contains('cbi-section')
			|| parent.classList.contains('cbi-section-node')
			|| parent.classList.contains('cbi-map')
			|| parent.id === 'includes'
			|| parent.hasAttribute('data-include'));
	}

	function hydrateLoader(node, cls, attr, kind, render) {
		var label = (node.textContent || '').replace(/\s+/g, ' ').trim();
		var role = node.getAttribute('role');
		var busy = node.getAttribute('aria-busy');
		var fragment = render(kind, label);
		var generated = Array.from(fragment.childNodes);
		node.classList.add(cls);
		node.setAttribute(attr, kind);
		node.setAttribute('role', 'status');
		node.setAttribute('aria-busy', 'true');
		node.replaceChildren(fragment);

		// LuCI can reuse the placeholder itself as the container for the result.
		if (typeof MutationObserver !== 'function')
			return;
		var observer = new MutationObserver(function() {
			if (node.classList.contains('spinning') && node.classList.contains(cls) &&
				node.childNodes.length === generated.length && generated.every(function(n) { return n.parentNode === node; }))
				return;
			observer.disconnect();
			generated.forEach(function(n) { if (n.parentNode === node) n.remove(); });
			node.classList.remove(cls);
			node.removeAttribute(attr);
			if (node.getAttribute('role') === 'status')
				role == null ? node.removeAttribute('role') : node.setAttribute('role', role);
			if (node.getAttribute('aria-busy') === 'true')
				busy == null ? node.removeAttribute('aria-busy') : node.setAttribute('aria-busy', busy);
		});
		observer.observe(node, { childList: true, attributes: true, attributeFilter: ['class'] });
	}

	function hydrateSectionNode(node) {
		if (!isEligibleSectionLoader(node))
			return;
		hydrateLoader(node, 'mf-sec-skeleton', 'data-mf-sec-skel', inferSectionKind(node), renderSectionSkeleton);
	}

	function upgradeSectionLoaders(container) {
		if (!container || container.nodeType !== 1)
			return;
		hydrateSectionNode(container);
		var list = container.querySelectorAll ? container.querySelectorAll('div.spinning, p.spinning') : [];
		for (var i = 0; i < list.length; i++)
			hydrateSectionNode(list[i]);
	}

	function upgrade(root) {
		var viewEl = document.getElementById('view');
		var loader = viewEl && findThemeViewLoader(viewEl);
		if (loader)
			hydrateLoader(loader, 'mf-view-skeleton', 'data-mf-skel', resolveLayout(), renderViewSkeleton);
		if (root && root.nodeType === 1)
			upgradeSectionLoaders(root);
		else {
			var main = document.getElementById('maincontent');
			if (main)
				upgradeSectionLoaders(main);
		}
	}

	// Hydrate immediately (synchronously during theme.js before View Transition / first paint)
	upgrade(document);

	if (typeof observeLuciContainers === 'function')
		observeLuciContainers(upgrade);

	if (typeof window !== 'undefined') {
		window.mfSkeleton = {
			resolveLayout: resolveLayout,
			renderViewSkeleton: renderViewSkeleton,
			renderSectionSkeleton: renderSectionSkeleton,
			upgrade: upgrade
		};
	}
}
