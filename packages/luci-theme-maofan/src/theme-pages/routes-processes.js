var routesHelpers = typeof window !== 'undefined' && window.__mfThemeRuntime || {
	normalizeText: typeof normalizeText === 'function' ? normalizeText : null,
	setAttrIfChanged: typeof setAttrIfChanged === 'function' ? setAttrIfChanged : null,
	removeAttrIfPresent: typeof removeAttrIfPresent === 'function' ? removeAttrIfPresent : null,
	setStatusCardCollapsed: typeof setStatusCardCollapsed === 'function' ? setStatusCardCollapsed : null,
	setTextIfChanged: typeof setTextIfChanged === 'function' ? setTextIfChanged : null,
	setTooltip: typeof setTooltip === 'function' ? setTooltip : null,
	createSvgIcon: typeof createSvgIcon === 'function' ? createSvgIcon : null,
	THEME_ICON_PATHS: typeof THEME_ICON_PATHS !== 'undefined' ? THEME_ICON_PATHS : null
};
function mountThemeRoutesAndProcesses(observeLuciContainers) {
	var runtime = routesHelpers;
	var normalizeText = runtime.normalizeText;
	var setAttrIfChanged = runtime.setAttrIfChanged;
	var removeAttrIfPresent = runtime.removeAttrIfPresent;
	var setTextIfChanged = runtime.setTextIfChanged;
	var setTooltip = runtime.setTooltip || function(el, text, pos) {
		if (!el) return;
		if (text) { el.setAttribute('data-mf-tooltip', text); if (pos) el.setAttribute('data-mf-tooltip-pos', pos); }
		else el.removeAttribute('data-mf-tooltip');
		el.removeAttribute('title');
	};
	var setStatusCardCollapsed = runtime.setStatusCardCollapsed;
	var createSvgIcon = runtime.createSvgIcon;
	var THEME_ICON_PATHS = runtime.THEME_ICON_PATHS;
	/* ============================================================================
	 * Status → Routes & Status → Processes
	 * Unified MaoFan 16px collapsible cards + real-time search & segmented filters
	 * Page gated: zero work (no observer, no query) on every other page.
	 * ============================================================================ */
	var page = runtime.resolvePage ? runtime.resolvePage() : (document.body && document.body.getAttribute('data-page')) || '';
	if (page !== 'admin-status-routes' && page !== 'admin-status-processes')
		return;

	var subscriptions = [];

	function subscribe(root, apply, isBusy) {
		var pending = false;
		subscriptions.push({ root: root, schedule: function(records) {
			if (pending || (isBusy && isBusy()) || !records.some(function(record) {
				if (record.type !== 'childList' && record.type !== 'characterData')
					return false;
				var node = record.target;
				var inCard = node === root;
				while (node && node !== root) {
					if (node.classList && node.classList.contains('mf-fw-controls'))
						return false;
					if (node.classList && (node.classList.contains('mf-routes-card')
						|| node.classList.contains('mf-proc-card') || node.classList.contains('table')))
						inCard = true;
					node = node.parentNode;
				}
				/* New sections may be inserted outside an existing card. */
				var addsSection = Array.from(record.addedNodes || []).some(function(added) {
					return added.nodeType === 1 && (/^(H3|TABLE)$/.test(added.tagName)
						|| (added.querySelector && added.querySelector('h3, table, .table')));
				});
				return node === root && (inCard || addsSection);
			})) return;
			pending = true;
			requestAnimationFrame(function() {
				pending = false;
				apply();
			});
		} });
	}

	function createChip(label, value, active, extraClass) {
		var btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'mf-fw-chip' + (extraClass ? ' ' + extraClass : '') + (active ? ' is-active' : '');
		btn.setAttribute('data-value', value);
		btn.setAttribute('aria-pressed', active ? 'true' : 'false');
		btn.textContent = label;
		return btn;
	}

	function getDataRows(tbl) {
		if (!tbl)
			return [];
		return Array.from(tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr')).filter(function(r) {
			return !r.classList.contains('table-titles')
				&& !r.classList.contains('cbi-section-table-titles')
				&& !r.classList.contains('placeholder');
		});
	}

	function buildControlShell(placeholder, ariaLabel, toggleLabel) {
		var controls = document.createElement('div');
		controls.className = 'mf-fw-controls';

		var topRow = document.createElement('div');
		topRow.className = 'mf-fw-controls-top';

		/* Avoid the mobile native-toolbar div:has(> button) reset. */
		var searchWrap = document.createElement('span');
		searchWrap.className = 'mf-fw-search-wrap';

		var searchIcon = document.createElement('span');
		searchIcon.className = 'mf-fw-search-icon';
		searchIcon.setAttribute('aria-hidden', 'true');
		searchIcon.appendChild(createSvgIcon(THEME_ICON_PATHS.search));

		var searchInput = document.createElement('input');
		searchInput.type = 'search';
		searchInput.className = 'mf-fw-search';
		searchInput.placeholder = placeholder;
		searchInput.setAttribute('aria-label', ariaLabel);
		searchInput.setAttribute('data-mf-slash-search', '1');
		searchInput.setAttribute('autocomplete', 'off');
		searchInput.setAttribute('spellcheck', 'false');

		var clearBtn = document.createElement('button');
		clearBtn.type = 'button';
		clearBtn.className = 'mf-fw-search-clear';
		clearBtn.setAttribute('aria-label', '清除搜索');
		setTooltip(clearBtn, '清除搜索', 'top');
		clearBtn.textContent = '×';
		clearBtn.hidden = true;
		searchInput.addEventListener('keydown', function(event) {
			if (event.key === 'Escape' && !event.isComposing && searchInput.value) {
				event.preventDefault();
				clearBtn.click();
			}
		});

		searchWrap.appendChild(searchIcon);
		searchWrap.appendChild(searchInput);
		searchWrap.appendChild(clearBtn);

		var rightGroup = document.createElement('div');
		rightGroup.className = 'mf-fw-controls-actions';

		var countBadge = document.createElement('span');
		countBadge.className = 'mf-pill mf-fw-count';
		countBadge.textContent = '0 条';
		rightGroup.appendChild(countBadge);

		var toggleAllBtn = null;
		if (toggleLabel) {
			toggleAllBtn = document.createElement('button');
			toggleAllBtn.type = 'button';
			toggleAllBtn.className = 'mf-fw-action-btn mf-fw-toggle-all';
			toggleAllBtn.textContent = toggleLabel;
			toggleAllBtn.setAttribute('aria-pressed', 'false');
			rightGroup.appendChild(toggleAllBtn);
		}

		topRow.appendChild(searchWrap);
		topRow.appendChild(rightGroup);

		var filterRow = document.createElement('div');
		filterRow.className = 'mf-fw-controls-filters';

		controls.appendChild(topRow);
		controls.appendChild(filterRow);

		return {
			controls: controls,
			searchInput: searchInput,
			clearBtn: clearBtn,
			countBadge: countBadge,
			toggleAllBtn: toggleAllBtn,
			filterRow: filterRow
		};
	}

	function decorateCardHeader(h3, onToggle) {
		if (!h3 || h3.getAttribute('data-mf-card-head') === '1')
			return h3;
		setAttrIfChanged(h3, 'data-mf-card-head', '1');
		h3.classList.add('mf-fw-table-head');
		h3.setAttribute('role', 'button');
		h3.setAttribute('tabindex', '0');
		h3.setAttribute('aria-expanded', 'true');

		var titleText = normalizeText(h3.textContent);
		while (h3.firstChild)
			h3.removeChild(h3.firstChild);

		var chevron = document.createElement('span');
		chevron.className = 'mf-fw-chevron';
		chevron.setAttribute('aria-hidden', 'true');
		chevron.appendChild(createSvgIcon(THEME_ICON_PATHS.chevron));

		var titleSpan = document.createElement('span');
		titleSpan.className = 'mf-fw-table-title';
		titleSpan.textContent = titleText;

		var metaSpan = document.createElement('span');
		metaSpan.className = 'mf-pill mf-fw-table-meta';

		h3.appendChild(chevron);
		h3.appendChild(titleSpan);
		h3.appendChild(metaSpan);

		h3.addEventListener('click', onToggle);
		h3.addEventListener('keydown', function(ev) {
			if (!ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) {
				ev.preventDefault();
				onToggle();
			}
		});
		return h3;
	}

	function ensureEmptyBanner(parent, message, onReset) {
		var banner = parent.querySelector(':scope > .mf-fw-empty-state');
		if (banner)
			return banner;
		banner = document.createElement('div');
		banner.className = 'mf-fw-empty-state';
		banner.hidden = true;

		var msg = document.createElement('span');
		msg.textContent = message;

		var btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'mf-fw-reset-btn';
		btn.textContent = '重置筛选';
		btn.addEventListener('click', onReset);

		banner.appendChild(msg);
		banner.appendChild(btn);
		parent.appendChild(banner);
		return banner;
	}

	/* ============================================================================
	 * Status → Routes (ARP / IPv4 Routes / IPv6 Neighbours / IPv6 Routes)
	 * ============================================================================ */
	function mountRoutes(root) {
		if (!root || root.nodeType !== 1 || root._mfRoutesMounted)
			return;
		root._mfRoutesMounted = true;

		var state = {
			query: '',
			sectionFilter: '',
			ifaceFilter: '',
			manualCollapsed: Object.create(null),
			searchCollapsed: Object.create(null),
			nextSectionSeq: 0,
			lastSectionSig: '',
			lastIfaceSig: ''
		};

		var ui = null;
		var sectionGroup = null;
		var ifaceGroup = null;
		var resetBtn = null;

		function hasActiveFilter() {
			return state.query.length > 0 || state.sectionFilter !== '' || state.ifaceFilter !== '';
		}

		function shortSectionLabel(title, idx) {
			var t = normalizeText(title);
			var low = t.toLowerCase();
			if (low === 'arp')
				return 'ARP';
			if (/ipv6/.test(low) && /邻|neigh/i.test(t))
				return 'IPv6 邻居';
			if (/ipv6/.test(low) && /路由|route/i.test(t))
				return 'IPv6 路由';
			if (/ipv4/.test(low) && /路由|route/i.test(t))
				return 'IPv4 路由';
			return t || ('分组 ' + (idx + 1));
		}

		function extractRowIface(row) {
			var badge = row.querySelector('.ifacebadge, .mf-pill');
			if (badge)
				return normalizeText(badge.textContent);
			var cells = row.children || [];
			if (cells.length >= 3) {
				var first = normalizeText(cells[0].textContent);
				var last = normalizeText(cells[cells.length - 1].textContent);
				if (first && !/[.:]/.test(first))
					return first;
				if (last && !/[.:]/.test(last))
					return last;
			}
			return '';
		}

		function wrapSections() {
			var h3s = Array.from(root.querySelectorAll('h3'));
			h3s.forEach(function(h3) {
				if (h3.closest && h3.closest('.mf-status-card'))
					return;
				var next = h3.nextElementSibling;
				if (!next || !(next.classList && next.classList.contains('table')))
					return;
				var parent = h3.parentNode;
				if (!parent)
					return;

				var card = document.createElement('div');
				card.className = 'mf-status-card mf-routes-card';
				var idx = state.nextSectionSeq++;
				var key = 'sec-' + idx;
				var rawTitle = normalizeText(h3.textContent);
				card.setAttribute('data-mf-section', key);
				card.setAttribute('data-mf-section-label', shortSectionLabel(rawTitle, idx));
				card.setAttribute('data-mf-section-title', rawTitle);

				parent.insertBefore(card, h3);
				card.appendChild(h3);
				card.appendChild(next);
			});
		}

		function resetAll() {
			state.query = '';
			state.sectionFilter = '';
			state.ifaceFilter = '';
			state.searchCollapsed = Object.create(null);
			if (ui && ui.searchInput)
				ui.searchInput.value = '';
			applyAll();
		}

		function ensureControls() {
			if (ui && ui.controls.parentNode)
				return;
			var firstCard = root.querySelector('.mf-routes-card');
			if (!firstCard || !firstCard.parentNode)
				return;

			ui = buildControlShell('IP、网关或接口', '搜索路由与邻居表', '全部收起');

			sectionGroup = document.createElement('div');
			sectionGroup.className = 'mf-fw-chip-group mf-fw-seg';
			sectionGroup.setAttribute('data-group', 'section');

			ifaceGroup = document.createElement('div');
			ifaceGroup.className = 'mf-fw-chip-group mf-fw-seg';
			ifaceGroup.setAttribute('data-group', 'iface');

			var extraGroup = document.createElement('div');
			extraGroup.className = 'mf-fw-chip-group mf-fw-chip-extra';

			resetBtn = document.createElement('button');
			resetBtn.type = 'button';
			resetBtn.className = 'mf-fw-reset-btn';
			resetBtn.textContent = '重置筛选';
			resetBtn.hidden = true;
			extraGroup.appendChild(resetBtn);

			ui.filterRow.appendChild(sectionGroup);
			ui.filterRow.appendChild(ifaceGroup);
			ui.filterRow.appendChild(extraGroup);

			firstCard.parentNode.insertBefore(ui.controls, firstCard);

			ui.searchInput.addEventListener('input', function() {
				state.query = normalizeText(ui.searchInput.value).toLowerCase();
				state.searchCollapsed = Object.create(null);
				applyAll();
			});

			ui.clearBtn.addEventListener('click', function() {
				state.query = '';
				ui.searchInput.value = '';
				state.searchCollapsed = Object.create(null);
				applyAll();
				if (ui.searchInput.focus)
					ui.searchInput.focus();
			});

			sectionGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || '';
				state.sectionFilter = (state.sectionFilter === val) ? '' : val;
				state.searchCollapsed = Object.create(null);
				applyAll();
			});

			ifaceGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || '';
				state.ifaceFilter = (state.ifaceFilter === val) ? '' : val;
				state.searchCollapsed = Object.create(null);
				applyAll();
			});

			resetBtn.addEventListener('click', resetAll);

			ui.toggleAllBtn.addEventListener('click', function() {
				var cards = Array.from(root.querySelectorAll('.mf-routes-card')).filter(function(c) {
					return c.getAttribute('data-mf-status-hidden') !== '1';
				});
				if (!cards.length)
					return;
				var map = hasActiveFilter() ? state.searchCollapsed : state.manualCollapsed;
				var allCollapsed = cards.every(function(c) {
					return c.getAttribute('data-mf-collapsed') === '1';
				});
				var next = !allCollapsed;
				cards.forEach(function(c) {
					map[c.getAttribute('data-mf-section') || ''] = next;
				});
				applyAll(true);
			});
		}

		function syncDynamicChips(cards) {
			if (!sectionGroup || !ifaceGroup)
				return;

			var secList = cards.map(function(c) {
				return {
					key: c.getAttribute('data-mf-section') || '',
					label: c.getAttribute('data-mf-section-label') || ''
				};
			});
			var secSig = secList.map(function(s) { return s.key + ':' + s.label; }).join('|');
			if (secSig !== state.lastSectionSig) {
				state.lastSectionSig = secSig;
				while (sectionGroup.firstChild)
					sectionGroup.removeChild(sectionGroup.firstChild);
				sectionGroup.appendChild(createChip('全部', '', state.sectionFilter === ''));
				secList.forEach(function(s) {
					sectionGroup.appendChild(createChip(s.label, s.key, state.sectionFilter === s.key));
				});
			}

			var ifaceCounts = Object.create(null);
			cards.forEach(function(c) {
				var tbl = c.querySelector('table.table, .table');
				getDataRows(tbl).forEach(function(row) {
					var ifc = extractRowIface(row);
					if (ifc)
						ifaceCounts[ifc] = (ifaceCounts[ifc] || 0) + 1;
				});
			});
			var ifaces = Object.keys(ifaceCounts).sort(function(a, b) {
				return ifaceCounts[b] - ifaceCounts[a] || (a < b ? -1 : 1);
			}).slice(0, 8);
			var ifaceSig = ifaces.join('|');
			if (ifaceSig !== state.lastIfaceSig) {
				state.lastIfaceSig = ifaceSig;
				while (ifaceGroup.firstChild)
					ifaceGroup.removeChild(ifaceGroup.firstChild);
				if (ifaces.length > 1) {
					ifaceGroup.hidden = false;
					ifaceGroup.appendChild(createChip('全部接口', '', state.ifaceFilter === ''));
					ifaces.forEach(function(ifc) {
						ifaceGroup.appendChild(createChip(ifc, ifc.toLowerCase(), state.ifaceFilter === ifc.toLowerCase()));
					});
				} else {
					ifaceGroup.hidden = true;
				}
			}
		}

		function syncChipStates() {
			if (!ui)
				return;
			ui.clearBtn.hidden = state.query.length === 0;
			resetBtn.hidden = !hasActiveFilter();

			var sBtns = sectionGroup.querySelectorAll('button.mf-fw-chip');
			for (var i = 0; i < sBtns.length; i++) {
				var sv = sBtns[i].getAttribute('data-value') || '';
				var sOn = state.sectionFilter === sv;
				sBtns[i].classList.toggle('is-active', sOn);
				sBtns[i].setAttribute('aria-pressed', sOn ? 'true' : 'false');
			}
			var iBtns = ifaceGroup.querySelectorAll('button.mf-fw-chip');
			for (var j = 0; j < iBtns.length; j++) {
				var iv = iBtns[j].getAttribute('data-value') || '';
				var iOn = state.ifaceFilter === iv;
				iBtns[j].classList.toggle('is-active', iOn);
				iBtns[j].setAttribute('aria-pressed', iOn ? 'true' : 'false');
			}
		}

		function applyAll(animate) {
			wrapSections();
			ensureControls();
			var cards = Array.from(root.querySelectorAll('.mf-routes-card'));
			if (!cards.length)
				return;

			syncDynamicChips(cards);
			syncChipStates();

			var filtering = hasActiveFilter();
			var tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];

			var totalRows = 0;
			var matchedRows = 0;
			var visibleCards = 0;
			var allVisibleCollapsed = true;

			cards.forEach(function(card) {
				var key = card.getAttribute('data-mf-section') || '';
				var label = card.getAttribute('data-mf-section-label') || '';
				var title = card.getAttribute('data-mf-section-title') || label;
				var h3 = card.querySelector(':scope > h3');
				decorateCardHeader(h3, function() {
					var map = hasActiveFilter() ? state.searchCollapsed : state.manualCollapsed;
					var collapsed = card.getAttribute('data-mf-collapsed') === '1';
					map[key] = !collapsed;
					applyAll(true);
				});

				var secAllowed = !state.sectionFilter || state.sectionFilter === key;
				var tbl = card.querySelector('table.table, .table');
				var rows = getDataRows(tbl);
				var cardMatched = 0;
				var prefix = (label + ' ' + title).toLowerCase();

				rows.forEach(function(row) {
					totalRows++;
					var ok = secAllowed;
					if (ok && state.ifaceFilter) {
						var ifc = extractRowIface(row).toLowerCase();
						ok = ifc === state.ifaceFilter;
					}
					if (ok && tokens.length) {
						var hay = prefix + ' ' + normalizeText(row.textContent).toLowerCase();
						for (var k = 0; k < tokens.length; k++) {
							if (hay.indexOf(tokens[k]) === -1) {
								ok = false;
								break;
							}
						}
					}
					if (ok) {
						removeAttrIfPresent(row, 'data-mf-row-hidden');
						cardMatched++;
						matchedRows++;
					} else {
						setAttrIfChanged(row, 'data-mf-row-hidden', '1');
					}
				});

				var cardVisible = filtering
					? (secAllowed && (cardMatched > 0 || (rows.length === 0 && !state.ifaceFilter && !tokens.length)))
					: true;
				if (cardVisible)
					removeAttrIfPresent(card, 'data-mf-status-hidden');
				else
					setAttrIfChanged(card, 'data-mf-status-hidden', '1');

				var collapsed = filtering ? !!state.searchCollapsed[key] : !!state.manualCollapsed[key];
				setStatusCardCollapsed(card, h3, collapsed, animate === true);

				if (h3) {
					var meta = h3.querySelector('.mf-fw-table-meta');
					if (meta) {
						var metaTxt = filtering
							? ('命中 ' + cardMatched + ' / ' + rows.length + ' 条')
							: (rows.length + ' 条记录');
						setTextIfChanged(meta, metaTxt);
						meta.classList.toggle('tone-info', filtering);
					}
				}

				if (cardVisible) {
					visibleCards++;
					if (!collapsed)
						allVisibleCollapsed = false;
				}
			});

			if (ui) {
				var summary = filtering
					? ('命中 ' + matchedRows + ' / ' + totalRows + ' 条')
					: (cards.length + ' 分组 · ' + totalRows + ' 条记录');
				setTextIfChanged(ui.countBadge, summary);
				ui.countBadge.classList.toggle('tone-info', filtering);

				var allCol = visibleCards > 0 && allVisibleCollapsed;
				setTextIfChanged(ui.toggleAllBtn, allCol ? '全部展开' : '全部收起');
				setAttrIfChanged(ui.toggleAllBtn, 'aria-pressed', allCol ? 'true' : 'false');
			}

			var bannerParent = cards[0].parentNode || root;
			var banner = ensureEmptyBanner(bannerParent, '未找到匹配的路由或邻居记录', resetAll);
			banner.hidden = !(filtering && visibleCards === 0);
		}

		applyAll();
		subscribe(root, applyAll);
	}

	/* ============================================================================
	 * Status → System Processes (Search / Owner Filter / Sort / Hide Kernel Threads)
	 * ============================================================================ */
	function mountProcesses(root) {
		if (!root || root.nodeType !== 1 || root._mfProcsMounted)
			return;
		root._mfProcsMounted = true;

		var state = {
			query: '',
			ownerFilter: '',
			sortBy: 'pid',
			hideKernel: false,
			manualCollapsed: false,
			searchCollapsed: false,
			lastOwnerSig: ''
		};

		var ui = null;
		var ownerGroup = null;
		var sortGroup = null;
		var kernelChip = null;
		var resetBtn = null;
		var isReordering = false;

		function hasActiveFilter() {
			return state.query.length > 0
				|| state.ownerFilter !== ''
				|| state.hideKernel
				|| state.sortBy !== 'pid';
		}

		function parsePercent(str) {
			var m = normalizeText(str).match(/-?[0-9]+(?:\.[0-9]+)?/);
			return m ? parseFloat(m[0]) : 0;
		}

		function parsePid(row) {
			var c = row && row.children && row.children[0];
			var n = parseInt(normalizeText(c ? c.textContent : ''), 10);
			return isNaN(n) ? 0 : n;
		}

		function getOwner(row) {
			var c = row && row.children && row.children[1];
			return normalizeText(c ? c.textContent : '');
		}

		function getCommand(row) {
			var c = row && row.children && row.children[2];
			return normalizeText(c ? c.textContent : '');
		}

		function getCpu(row) {
			var c = row && row.children && row.children[3];
			return parsePercent(c ? c.textContent : '0');
		}

		function getMem(row) {
			var c = row && row.children && row.children[4];
			return parsePercent(c ? c.textContent : '0');
		}

		function isKernelThread(cmd) {
			return /^\[.+\]$/.test(cmd);
		}

		function ensureProcessCard() {
			var existing = root.querySelector('.mf-proc-card');
			if (existing)
				return existing;
			var tbl = root.querySelector('table.table, .table');
			if (!tbl || !tbl.parentNode)
				return null;

			var card = document.createElement('div');
			card.className = 'mf-status-card mf-proc-card';

			var h3 = document.createElement('h3');
			h3.textContent = '运行中进程';

			tbl.parentNode.insertBefore(card, tbl);
			card.appendChild(h3);
			card.appendChild(tbl);
			return card;
		}

		function resetAll() {
			state.query = '';
			state.ownerFilter = '';
			state.sortBy = 'pid';
			state.hideKernel = false;
			state.searchCollapsed = false;
			if (ui && ui.searchInput)
				ui.searchInput.value = '';
			applyAll();
		}

		function ensureControls(card) {
			if (ui && ui.controls.parentNode)
				return;
			if (!card || !card.parentNode)
				return;

			ui = buildControlShell('PID、用户或命令', '搜索系统进程', null);

			ownerGroup = document.createElement('div');
			ownerGroup.className = 'mf-fw-chip-group mf-fw-seg';
			ownerGroup.setAttribute('data-group', 'owner');

			sortGroup = document.createElement('div');
			sortGroup.className = 'mf-fw-chip-group mf-fw-seg';
			sortGroup.setAttribute('data-group', 'sort');
			[
				{ value: 'pid', label: 'PID 排序' },
				{ value: 'cpu', label: 'CPU 降序' },
				{ value: 'mem', label: '内存降序' }
			].forEach(function(opt) {
				sortGroup.appendChild(createChip(opt.label, opt.value, opt.value === 'pid'));
			});

			var extraGroup = document.createElement('div');
			extraGroup.className = 'mf-fw-chip-group mf-fw-chip-extra';

			kernelChip = createChip('隐藏内核线程', 'kernel', false, 'mf-fw-traffic-chip');

			resetBtn = document.createElement('button');
			resetBtn.type = 'button';
			resetBtn.className = 'mf-fw-reset-btn';
			resetBtn.textContent = '重置筛选';
			resetBtn.hidden = true;

			extraGroup.appendChild(kernelChip);
			extraGroup.appendChild(resetBtn);

			ui.filterRow.appendChild(ownerGroup);
			ui.filterRow.appendChild(sortGroup);
			ui.filterRow.appendChild(extraGroup);

			card.parentNode.insertBefore(ui.controls, card);

			ui.searchInput.addEventListener('input', function() {
				state.query = normalizeText(ui.searchInput.value).toLowerCase();
				state.searchCollapsed = false;
				applyAll();
			});

			ui.clearBtn.addEventListener('click', function() {
				state.query = '';
				ui.searchInput.value = '';
				state.searchCollapsed = false;
				applyAll();
				if (ui.searchInput.focus)
					ui.searchInput.focus();
			});

			ownerGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || '';
				state.ownerFilter = (state.ownerFilter === val) ? '' : val;
				state.searchCollapsed = false;
				applyAll();
			});

			sortGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || 'pid';
				state.sortBy = val;
				applyAll();
			});

			kernelChip.addEventListener('click', function() {
				state.hideKernel = !state.hideKernel;
				state.searchCollapsed = false;
				applyAll();
			});

			resetBtn.addEventListener('click', resetAll);
		}

		function syncOwnerChips(rows) {
			if (!ownerGroup)
				return;
			var counts = Object.create(null);
			rows.forEach(function(r) {
				var owner = getOwner(r);
				if (owner)
					counts[owner] = (counts[owner] || 0) + 1;
			});
			var owners = Object.keys(counts).sort(function(a, b) {
				return counts[b] - counts[a] || (a < b ? -1 : 1);
			});
			var top = owners.slice(0, 5);
			var hasOther = owners.length > 5;
			var sig = top.join('|') + (hasOther ? '|__other' : '');
			if (sig === state.lastOwnerSig)
				return;
			state.lastOwnerSig = sig;

			while (ownerGroup.firstChild)
				ownerGroup.removeChild(ownerGroup.firstChild);
			if (owners.length > 1) {
				ownerGroup.hidden = false;
				ownerGroup.appendChild(createChip('全部用户', '', state.ownerFilter === ''));
				top.forEach(function(owner) {
					ownerGroup.appendChild(createChip(owner, owner.toLowerCase(), state.ownerFilter === owner.toLowerCase()));
				});
				if (hasOther)
					ownerGroup.appendChild(createChip('其他', '__other', state.ownerFilter === '__other'));
			} else {
				ownerGroup.hidden = true;
			}
			ownerGroup._mfTopOwners = top.map(function(o) { return o.toLowerCase(); });
		}

		function syncControlStates() {
			if (!ui)
				return;
			ui.clearBtn.hidden = state.query.length === 0;
			resetBtn.hidden = !hasActiveFilter();
			kernelChip.classList.toggle('is-active', state.hideKernel);
			kernelChip.setAttribute('aria-pressed', state.hideKernel ? 'true' : 'false');

			var oBtns = ownerGroup.querySelectorAll('button.mf-fw-chip');
			for (var i = 0; i < oBtns.length; i++) {
				var ov = oBtns[i].getAttribute('data-value') || '';
				var oOn = state.ownerFilter === ov;
				oBtns[i].classList.toggle('is-active', oOn);
				oBtns[i].setAttribute('aria-pressed', oOn ? 'true' : 'false');
			}
			var sBtns = sortGroup.querySelectorAll('button.mf-fw-chip');
			for (var j = 0; j < sBtns.length; j++) {
				var sv = sBtns[j].getAttribute('data-value') || 'pid';
				var sOn = state.sortBy === sv;
				sBtns[j].classList.toggle('is-active', sOn);
				sBtns[j].setAttribute('aria-pressed', sOn ? 'true' : 'false');
			}
		}

		function sortRows(rows) {
			if (rows.length < 2)
				return;
			var parent = rows[0].parentNode;
			if (!parent)
				return;
			var sorted = rows.slice().sort(function(a, b) {
				if (state.sortBy === 'cpu') {
					var dc = getCpu(b) - getCpu(a);
					if (dc !== 0) return dc;
				} else if (state.sortBy === 'mem') {
					var dm = getMem(b) - getMem(a);
					if (dm !== 0) return dm;
				}
				return parsePid(a) - parsePid(b);
			});

			var changed = false;
			for (var i = 0; i < sorted.length; i++) {
				if (sorted[i] !== rows[i]) {
					changed = true;
					break;
				}
			}
			if (!changed)
				return;

			isReordering = true;
			try {
				sorted.forEach(function(r) {
					parent.appendChild(r);
				});
			} finally {
				isReordering = false;
			}
		}

		function applyAll(animate) {
			var card = ensureProcessCard();
			if (!card)
				return;
			ensureControls(card);

			var h3 = card.querySelector(':scope > h3');
			decorateCardHeader(h3, function() {
				var filtering = state.query.length > 0 || state.ownerFilter !== '' || state.hideKernel;
				var collapsed = card.getAttribute('data-mf-collapsed') === '1';
				if (filtering)
					state.searchCollapsed = !collapsed;
				else
					state.manualCollapsed = !collapsed;
				applyAll(true);
			});

			var tbl = card.querySelector('table.table, .table');
			var rows = getDataRows(tbl);

			syncOwnerChips(rows);
			syncControlStates();
			sortRows(rows);

			var filtering = state.query.length > 0 || state.ownerFilter !== '' || state.hideKernel;
			var tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];
			var topOwners = (ownerGroup && ownerGroup._mfTopOwners) || [];

			var matched = 0;
			var sumCpu = 0;
			var sumMem = 0;

			rows.forEach(function(row) {
				var owner = getOwner(row).toLowerCase();
				var cmd = getCommand(row);
				sumCpu += getCpu(row);
				sumMem += getMem(row);

				var ok = true;
				if (state.hideKernel && isKernelThread(cmd))
					ok = false;
				if (ok && state.ownerFilter) {
					if (state.ownerFilter === '__other')
						ok = topOwners.indexOf(owner) === -1;
					else
						ok = owner === state.ownerFilter;
				}
				if (ok && tokens.length) {
					var hay = (parsePid(row) + ' ' + owner + ' ' + cmd).toLowerCase();
					for (var k = 0; k < tokens.length; k++) {
						if (hay.indexOf(tokens[k]) === -1) {
							ok = false;
							break;
						}
					}
				}

				if (ok) {
					removeAttrIfPresent(row, 'data-mf-row-hidden');
					matched++;
				} else {
					setAttrIfChanged(row, 'data-mf-row-hidden', '1');
				}
			});

			var collapsed = filtering ? state.searchCollapsed : state.manualCollapsed;
			setStatusCardCollapsed(card, h3, collapsed, animate === true);

			if (h3) {
				var meta = h3.querySelector('.mf-fw-table-meta');
				if (meta) {
					var metaTxt = filtering
						? ('命中 ' + matched + ' / ' + rows.length + ' 进程')
						: (rows.length + ' 进程 · CPU ' + Math.round(sumCpu) + '% · 内存 ' + Math.round(sumMem) + '%');
					setTextIfChanged(meta, metaTxt);
					meta.classList.toggle('tone-info', filtering);
				}
			}

			if (ui) {
				var badgeTxt = filtering
					? ('命中 ' + matched + ' / ' + rows.length + ' 进程')
					: (rows.length + ' 进程');
				setTextIfChanged(ui.countBadge, badgeTxt);
				ui.countBadge.classList.toggle('tone-info', filtering);
			}

			var empty = filtering && matched === 0 && rows.length > 0;
			if (empty)
				setAttrIfChanged(card, 'data-mf-status-hidden', '1');
			else
				removeAttrIfPresent(card, 'data-mf-status-hidden');

			var banner = ensureEmptyBanner(card.parentNode || root, '未找到匹配的系统进程', resetAll);
			banner.hidden = !empty;
		}

		applyAll();
		subscribe(root, applyAll, function() { return isReordering; });
	}

	observeLuciContainers(function(target) {
		if (subscriptions.some(function(sub) {
			for (var node = target; node; node = node.parentNode)
				if (node === sub.root) return true;
			return false;
		})) return;
		if (page === 'admin-status-routes')
			mountRoutes(target);
		else if (page === 'admin-status-processes')
			mountProcesses(target);
	}, function(records) {
		subscriptions = subscriptions.filter(function(sub) { return sub.root.isConnected !== false; });
		subscriptions.forEach(function(sub) { sub.schedule(records); });
	});
}

if (typeof window !== 'undefined' && window.__mfThemeRuntime && typeof window.__mfThemeRuntime.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('routes-processes', mountThemeRoutesAndProcesses);
