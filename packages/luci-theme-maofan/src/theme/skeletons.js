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

	function pageHead() {
		return [group('head', [bar('mf-skel-h2')])];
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
			items.push(bar(i ? 'mf-skel-btn-sm' : 'mf-skel-btn-md'));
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
		if (/^admin-status-overview(?:-|$)/.test(page))
			return 'status-overview';
		if (/^admin-status-realtime/.test(page) || /^admin-statistics-graphs/.test(page) || page === 'admin-status-channel_analysis')
			return 'realtime';
		if (/^admin-status-(?:syslog|dmesg|logs)/.test(page))
			return 'logs';
		if (/^admin-status-(?:routes|processes|iptables|nftables|firewall|conntrack)/.test(page))
			return 'filter-table';
		if (/^admin-system-(?:opkg|packages|package-manager)/.test(page))
			return 'packages';
		if (/^admin-network-(?:network|wireless|interfaces)(?:-|$)/.test(page))
			return 'network-cards';
		if (/^admin-system-(?:flash|backup|upgrade)(?:-|$)/.test(page))
			return 'backup';
		if (/^admin-system-(?:filebrowser|ttyd|terminal)|^admin-services-(?:ttyd|terminal|netdata|adguardhome-dashboard)(?:-|$)/.test(page))
			return 'embedded';
		if (/^admin-system-(?:customcommands|startup-local)|^admin-network-firewall-custom/.test(page))
			return 'editor';
		if (page === 'admin-system-filetransfer') return 'file-transfer';
		if (page === 'admin-system-reboot') return 'single-action';
		if (/^admin-services-passwall-(?:log|rule_list)(?:-|$)/.test(page)) return 'editor';
		if (/^admin-services-passwall-(?:node_list|node_subscribe|acl|server)(?:-|$)/.test(page)) return 'table-list';
		if (/^admin-(?:services-(?:ddns-go|passwall|nps|upnp|mia|eqos)|vpn-zerotier|network-(?:socat|turboacc))(?:-|$)/.test(page))
			return 'service';
		if (page === 'admin-system-crontab')
			return 'crontab';
		if (page === 'admin-network-diagnostics')
			return 'diagnostics';
		if (/^admin-network-(?:firewall|dhcp|routes|routing|hosts|switch)/.test(page)
			|| /^admin-system-(?:startup|mounts|fstab|leds)/.test(page)
			|| /^admin-(?:status-wireguard|services-(?:ddns|smartdns)|vpn-wireguard)(?:-|$)/.test(page))
			return 'table-list';
		return 'form-settings';
	}

	/* Only the page-sized loader owns the available height. Section spinners,
	 * dialogs and individual command buttons keep their intrinsic size. */
	function group(cls, children) {
		return mk('div', 'mf-skel-' + cls, children);
	}

	function heading(width) {
		return group('section-heading', [bar('mf-skel-glyph'), bar('mf-skel-h3', width)]);
	}

	function actions(count) {
		var items = [];
		for (var i = 0; i < count; i++)
			items.push(bar('mf-skel-inline'));
		return group('inline-actions', items);
	}

	function toolbar() {
		return card([group('filter-row', [
			bar('mf-skel-search'),
			group('pills', [bar('mf-skel-badge'), bar('mf-skel-badge'), bar('mf-skel-btn-sm')])
		])], 'mf-skel-filter-card');
	}

	function layoutPage(content, variant) {
		var page = mk('div', 'mf-page-skel', content);
		if (variant) page.dataset.variant = variant;
		return page;
	}

	function dataCard(rows, titleWidth, extra) {
		return card([
			group('head', [heading(titleWidth), bar('mf-skel-badge')]),
			tableRows(rows, true)
		], 'mf-skel-data' + (extra ? ' ' + extra : ''));
	}

	function chart() {
		// Only show the plotting area and axes. Pending data has no trend yet.
		return group('chart-box', [
			group('y-axis', [bar(), bar(), bar(), bar()]),
			group('x-axis', [bar(), bar(), bar(), bar(), bar()])
		]);
	}

	function buildDashboard() {
		var metrics = card([], 'mf-skel-kpi-grid');
		for (var i = 0; i < 2; i++)
			metrics.appendChild(group('kpi', [
				bar('mf-skel-kpi-lbl'), bar('mf-skel-kpi-val'), bar('mf-skel-kpi-sub')
			]));
		var traffic = card([
			group('head', [heading('74px'), tabStrip(3)]),
			group('rates', [
				group('kpi', [bar('mf-skel-kpi-lbl'), bar('mf-skel-kpi-val')]),
				group('kpi', [bar('mf-skel-kpi-lbl'), bar('mf-skel-kpi-val')])
			]), chart()
		], 'mf-skel-traffic');
		var network = card([group('head', [heading('70px'), bar('mf-skel-badge')]), kvRows(6)], 'mf-skel-wan');
		var clients = dataCard(7, '56px', 'mf-skel-devices');
		var hardware = group('hardware', [
			card([heading('92px'), kvRows(1), ringGrid(2), kvRows(1), actions(3)]),
			card([heading('72px'), kvRows(3)])
		]);
		return layoutPage([
			group('head', [group('head-left', [bar('mf-skel-h2', '212px'), bar('mf-skel-badge')]), bar('mf-skel-btn-sm')]),
			group('mid-grid', [traffic, metrics, clients, network, hardware])
		], 'dashboard');
	}

	function buildConnectionsGraph() {
		var chips = mk('div', 'mf-skel-chips-row');
		for (var i = 0; i < 5; i++)
			chips.appendChild(bar('mf-skel-chip'));
		var leftCol = mk('div', 'mf-skel-cg-col');
		var rightCol = mk('div', 'mf-skel-cg-col');
		var flowCol = mk('div', 'mf-skel-cg-links');
		for (var s = 0; s < 6; s++) {
			leftCol.appendChild(mk('div', 'mf-skel-cg-node', [
				bar('', '72%', '13px'),
				bar('', '48%', '10px')
			]));
		}
		for (var t = 0; t < 7; t++) {
			rightCol.appendChild(mk('div', 'mf-skel-cg-node', [
				bar('', '78%', '13px'),
				bar('', '54%', '10px')
			]));
		}
		var flowWidths = ['100%', '88%', '96%', '84%', '92%', '96%', '88%'];
		for (var f = 0; f < flowWidths.length; f++)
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
		var summary = group('overview-grid', [
			card([heading('42px'), kvRows(9)], 'mf-skel-system'),
			card([heading('42px'), ringGrid(3)]),
			card([heading('42px'), ringGrid(2)])
		]);
		return layoutPage(pageHead().concat([summary, dataCard(6, '86px')]), 'overview');
	}

	function buildRealtime(page) {
		var stage = card([
			group('head', [group('pills', [bar('mf-skel-badge'), bar('mf-skel-badge')]), bar('mf-skel-btn-md')]),
			chart()
		], 'mf-skel-rt-stage');
		var summary = card([group('dual-grid', [
			group('mini-card', [heading('42px'), actions(3)]),
			group('mini-card', [heading('42px'), actions(3)])
		])], 'mf-skel-rt-summary');
		var parts = pageHead().concat([tabStrip(3), stage, summary]);
		if (/(?:connections|conntrack)/.test(page))
			parts.push(dataCard(4, '96px'));
		return layoutPage(parts, 'realtime');
	}

	function logBody(count) {
		var widths = [84, 66, 92, 74, 58, 88, 79, 62, 90, 70, 52, 82];
		var lines = [];
		for (var i = 0; i < count; i++)
			lines.push(bar('mf-skel-log-line', widths[i % widths.length] + '%'));
		return group('log-body', lines);
	}

	function buildLogs() {
		var terminal = card([
			group('log-bar', [bar('mf-skel-search'), group('head-right', [bar('mf-skel-badge'), bar('mf-skel-btn-sm'), bar('mf-skel-btn-sm')])]),
			logBody(30)
		], 'mf-skel-log-card');
		return layoutPage(pageHead().concat([terminal]), 'logs');
	}

	function buildFilterTable(page) {
		var single = /processes|conntrack/.test(page);
		var parts = pageHead().concat([toolbar(), dataCard(single ? 12 : 5, '72px')]);
		if (!single)
			parts.push(dataCard(6, '102px'));
		return layoutPage(parts, single ? 'processes' : 'routes');
	}

	function buildPackages() {
		var topCard = card([
			group('package-space', [bar('mf-skel-h3', '72px'), bar('mf-skel-pkg-prog')]),
			group('package-input', [bar('mf-skel-form-label', '64px'), bar('mf-skel-form-control')]),
			group('package-input', [bar('mf-skel-form-label', '110px'), bar('mf-skel-form-control')]),
			group('package-input', [bar('mf-skel-form-label', '40px'), actions(3)])
		], 'mf-skel-packages');
		return layoutPage(pageHead().concat([topCard, tabStrip(3), card([tableRows(10, true)], 'mf-skel-data')]), 'packages');
	}

	function buildNetworkCards(page) {
		var rows = [], i;
		if (page.indexOf('wireless') !== -1) {
			for (i = 0; i < 4; i++)
				rows.push(group('radio-row', [
					bar('mf-skel-badge'),
					group('radio-info', [bar('mf-skel-h3', '178px'), kvRows(i % 2 ? 3 : 2)]),
					actions(3)
				]));
			return layoutPage([
				card([heading('78px')].concat(rows), 'mf-skel-radios'),
				dataCard(4, '120px')
			], 'wireless');
		}
		for (i = 0; i < 4; i++)
			rows.push(card([
				group('head', [bar('mf-skel-btn-sm'), bar('mf-skel-badge')]),
				kvRows(i % 3 === 1 ? 7 : 6), actions(4)
			], 'mf-skel-net-row'));
		return layoutPage([
			tabStrip(3), heading('48px'), group('network-grid', rows), actionFooter(3)
		], 'interfaces');
	}

	function buildCrontab() {
		var rows = [];
		var widths = [62, 84, 50, 76, 66, 54, 74];
		for (var i = 0; i < widths.length; i++)
			rows.push(group('cron-row', [
				bar('mf-skel-toggle'),
				group('cron-text', [bar('mf-skel-h3', '124px'), bar('mf-skel-td', widths[i] + '%')]),
				actions(3)
			]));
		return layoutPage(pageHead().concat([
			card([group('filter-row', [tabStrip(2), bar('mf-skel-badge'), bar('mf-skel-btn-md')])], 'mf-skel-filter-card'),
			card(rows, 'mf-skel-tasks'), actionFooter(3)
		]), 'crontab');
	}

	function buildDiagnostics() {
		var cols = [];
		for (var i = 0; i < 3; i++)
			cols.push(card([bar('mf-skel-form-control'), bar('mf-skel-btn-md', [104, 138, 80][i] + 'px')]));
		return layoutPage(pageHead().concat([
			group('diag-grid', cols),
			card([logBody(16)], 'mf-skel-log-card')
		]), 'diagnostics');
	}

	function fields(count, compact) {
		var widths = [72, 56, 82, 68, 86, 62];
		var rows = [];
		for (var i = 0; i < count; i++) {
			var toggle = compact && i % 4 === 1;
			rows.push(group('form-row' + (toggle ? ' is-toggle' : ''), [
				bar('mf-skel-form-label', widths[i % widths.length] + 'px'),
				bar(toggle ? 'mf-skel-toggle' : 'mf-skel-form-control')
			]));
		}
		return group('fields' + (compact ? ' is-grid' : ''), rows);
	}

	function buildTableList(page) {
		var parts = pageHead();
		if (/^admin-network-dhcp/.test(page)) {
			parts.push(card([tabStrip(5), fields(8, true)]), dataCard(5, '118px'));
			return layoutPage(parts.concat([actionFooter(3)]), 'dhcp');
		}
		if (/network-firewall/.test(page) && !/rules|forwards|redirects|ipsets|snats/.test(page)) {
			parts.push(tabStrip(4), card([heading('86px'), fields(6, true)]), dataCard(4, '108px'));
			return layoutPage(parts.concat([actionFooter(3)]), 'firewall');
		}
		var startup = /system-startup/.test(page);
		if (startup || /network-(?:firewall|routes|routing)/.test(page))
			parts.push(tabStrip(startup ? 2 : 4));
		parts.push(dataCard(startup ? 12 : 7, '92px'));
		if (/mounts|fstab|routes|routing|switch|wireguard/.test(page))
			parts.push(dataCard(5, '78px'));
		if (!startup && !/^admin-status-/.test(page))
			parts.push(actionFooter(3));
		return layoutPage(parts, startup ? 'startup' : 'list');
	}

	function buildBackup() {
		return layoutPage(pageHead().concat([
			tabStrip(2),
			card([heading('92px'), fields(2, false), group('file-row', [
				bar('mf-skel-form-label', '82px'), bar('mf-skel-dropzone')
			])]),
			card([heading('116px'), group('file-row', [
				bar('mf-skel-form-label', '76px'), bar('mf-skel-dropzone')
			])])
		]), 'backup');
	}

	function buildFormSettings(page) {
		var system = /^admin-system-system(?:-|$)/.test(page);
		var admin = /^admin-system-admin(?:-|$)/.test(page);
		var service = /^admin-(?:services|vpn|nas)-/.test(page);
		var parts = pageHead();
		var rows = [tabStrip(system ? 4 : 3)];
		if (system)
			rows.push(group('time', [bar('mf-skel-form-label', '82px'), bar('mf-skel-h3', '160px'), actions(2)]));
		rows.push(fields(admin ? 3 : (system ? 6 : 8), system || service));
		parts.push(card(rows, 'mf-skel-settings'));
		if (admin || system || service)
			parts.push(card([heading('86px'), fields(3, service)], 'mf-skel-settings'));
		parts.push(actionFooter(3));
		return layoutPage(parts, system ? 'system' : admin ? 'admin' : service ? 'service' : 'settings');
	}

	function buildService(page) {
		var passwall = /^admin-services-passwall/.test(page);
		var routes = /-(?:mia|socat|eqos|upnp)$/.test(page);
		var speed = /-turboacc$/.test(page);
		var parts = passwall ? [tabStrip(7)] : pageHead();
		if (passwall || speed) {
			var tiles = group('service-grid');
			for (var i = 0; i < (passwall ? 8 : 4); i++)
				tiles.appendChild(group('service-tile', [
					bar('mf-skel-service-icon'),
					group('service-label', [bar('mf-skel-h3', '64%'), bar('mf-skel-td', '82%')])
				]));
			parts.push(card([heading('72px'), tiles], 'mf-skel-service-status'));
		} else if (/-upnp$/.test(page)) {
			parts.push(dataCard(3, '124px'));
		} else if (!/-(?:eqos|socat)$/.test(page)) {
			parts.push(card([group('head', [bar('mf-skel-badge'), bar('mf-skel-btn-sm')])], 'mf-skel-filter-card'));
		}
		var controls = [];
		if (passwall || /-(?:nps|upnp)$/.test(page)) controls.push(tabStrip(passwall ? 5 : 3));
		controls.push(fields(passwall || routes ? 4 : 8, true));
		parts.push(card(controls, 'mf-skel-settings'));
		if (passwall || routes) parts.push(dataCard(5, '104px'));
		return layoutPage(parts.concat([actionFooter(3)]), passwall ? 'passwall' : speed ? 'accelerator' : routes ? 'service-list' : 'service');
	}

	function buildTransfer() {
		return layoutPage([
			group('transfer', [
				group('transfer-col', [bar('mf-skel-h2', '60px'), card([bar('mf-skel-h3'), bar('mf-skel-dropzone'), bar('mf-skel-btn-sm')])]),
				group('transfer-col', [bar('mf-skel-h2', '60px'), card([bar('mf-skel-h3'), bar('mf-skel-form-control'), bar('mf-skel-btn-sm')])])
			]), dataCard(5, '108px')
		], 'file-transfer');
	}

	function buildSingleAction() {
		return layoutPage(pageHead().concat([
			card([heading('118px'), bar('mf-skel-td', '65%'), bar('mf-skel-btn-md')], 'mf-skel-single-action')
		]), 'single-action');
	}

	function buildEditor() {
		return layoutPage(pageHead().concat([
			tabStrip(2), card([heading('102px'), logBody(20)], 'mf-skel-editor'), actionFooter(2)
		]), 'editor');
	}

	function buildEmbedded() {
		return layoutPage(pageHead().concat([
			card([group('head', [bar('mf-skel-h3'), bar('mf-skel-btn-sm')]), bar('mf-skel-pane')], 'mf-skel-embedded')
		]), 'embedded');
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
		service: buildService,
		'file-transfer': buildTransfer,
		'single-action': buildSingleAction,
		backup: buildBackup,
		editor: buildEditor,
		embedded: buildEmbedded,
		'form-settings': buildFormSettings
	};

	function renderViewSkeleton(layout, labelText, targetPage) {
		var key = Object.prototype.hasOwnProperty.call(VIEW_BUILDERS, layout) ? layout : 'form-settings';
		var frag = document.createDocumentFragment();
		var sr = document.createElement('span');
		sr.className = 'mf-sr-only';
		sr.textContent = labelText || '正在加载视图…';
		frag.appendChild(sr);
		var body = VIEW_BUILDERS[key](targetPage || normalizePageKey(document.body.dataset.page, window.location.pathname));
		if (!body.dataset.variant) body.dataset.variant = key;

		// A LuCI view can be preceded by the real heading or route tabs.
		// Keep those in place and avoid showing a second placeholder for them.
		if (!targetPage) {
			var title = document.querySelector('#maincontent > h2');
			var tabs = document.getElementById('tabmenu');
			var header = body.querySelector(':scope > .mf-skel-head');
			if (header && title && title.offsetHeight) header.remove();
			if (tabs && tabs.offsetHeight && (key === 'realtime' || key === 'table-list' || key === 'editor')) {
				var strip = body.querySelector(':scope > .mf-skel-tabs');
				if (strip) strip.remove();
			}
		}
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
			wrap.appendChild(chart());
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
		if (layout === 'logs' || layout === 'editor')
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

	// The server may resolve a menu link to a Lua form without a #view
	// loader. Preview only slow document navigations, then let LuCI take over.
	var pendingTimer, pendingFrame;
	function clearNavigation() {
		clearTimeout(pendingTimer);
		pendingTimer = null;
		if (pendingFrame) {
			pendingFrame.remove();
			pendingFrame = null;
			window.removeEventListener('resize', fitNavigation);
			document.removeEventListener('keydown', cancelOnEscape);
		}
	}

	function cancelOnEscape(event) {
		if (event.key === 'Escape') clearNavigation();
	}

	function fitNavigation() {
		if (!pendingFrame) return;
		var main = document.getElementById('maincontent');
		if (!main) return clearNavigation();
		var bounds = main.getBoundingClientRect();
		var nav = document.querySelector('body > header');
		var top = nav && nav.offsetWidth > window.innerWidth * .7 ? nav.getBoundingClientRect().bottom : 0;
		var style = getComputedStyle(main);
		pendingFrame.style.left = Math.max(0, bounds.left) + 'px';
		pendingFrame.style.right = Math.max(0, document.documentElement.clientWidth - bounds.right) + 'px';
		pendingFrame.style.top = Math.max(0, Math.min(top, 130)) + 'px';
		pendingFrame.style.paddingInline = style.paddingLeft + ' ' + style.paddingRight;
	}

	function previewNavigation(path) {
		clearNavigation();
		var page = normalizePageKey('', path);
		if (!/^admin-(?:dashboard|network|status|system|vpn|services|nas)(?:-|$)/.test(page)
			|| /(?:release_ram|logout|reboot|download|restart|shutdown)(?:-|$)/.test(page)) return false;
		pendingTimer = setTimeout(function() {
			if (document.hidden || !document.getElementById('maincontent')) return;
			var stage = mk('div', 'mf-view-skeleton');
			var key = resolveLayout(page, '');
			stage.setAttribute('data-mf-skel', key);
			stage.appendChild(renderViewSkeleton(key, '正在加载页面…', page));
			pendingFrame = mk('div', 'mf-route-preview', [stage]);
			pendingFrame.setAttribute('role', 'status');
			pendingFrame.setAttribute('aria-busy', 'true');
			fitNavigation();
			document.body.appendChild(pendingFrame);
			window.addEventListener('resize', fitNavigation);
			document.addEventListener('keydown', cancelOnEscape);
			pendingTimer = setTimeout(clearNavigation, 8000);
		}, 150);
		return true;
	}

	// Hydrate immediately (synchronously during theme.js before View Transition / first paint)
	upgrade(document);

	if (typeof observeLuciContainers === 'function')
		observeLuciContainers(upgrade);

	if (typeof window !== 'undefined') {
		if (window.addEventListener) {
			window.addEventListener('pagehide', clearNavigation);
			window.addEventListener('pageshow', clearNavigation);
		}
		window.mfSkeleton = {
			previewNavigation: previewNavigation,
			clearNavigation: clearNavigation,
			resolveLayout: resolveLayout,
			renderViewSkeleton: renderViewSkeleton,
			renderSectionSkeleton: renderSectionSkeleton,
			upgrade: upgrade
		};
	}
}
