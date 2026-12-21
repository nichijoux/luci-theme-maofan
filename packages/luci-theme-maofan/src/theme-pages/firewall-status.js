var firewallHelpers = typeof window !== 'undefined' && window.__mfThemeRuntime || {
	normalizeText: typeof normalizeText === 'function' ? normalizeText : null,
	setAttrIfChanged: typeof setAttrIfChanged === 'function' ? setAttrIfChanged : null,
	removeAttrIfPresent: typeof removeAttrIfPresent === 'function' ? removeAttrIfPresent : null,
	setStatusCardCollapsed: typeof setStatusCardCollapsed === 'function' ? setStatusCardCollapsed : null,
	setTextIfChanged: typeof setTextIfChanged === 'function' ? setTextIfChanged : null,
	setTooltip: typeof setTooltip === 'function' ? setTooltip : null,
	createSvgIcon: typeof createSvgIcon === 'function' ? createSvgIcon : null,
	THEME_ICON_PATHS: typeof THEME_ICON_PATHS !== 'undefined' ? THEME_ICON_PATHS : null
};
function mountThemeFirewallStatus(observeLuciContainers) {
	var runtime = firewallHelpers;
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
	 * Status → Firewall (iptables / nftables)
	 * Collapsible Table/Chain sections + Search & Multi-facet Filter Bar
	 * Page gated: zero work (no observer, no query) on every other page.
	 * ============================================================================ */
	var page = runtime.resolvePage ? runtime.resolvePage() : (document.body && document.body.getAttribute('data-page')) || '';
	if (!/^admin-status-(?:iptables|nftables)/.test(page))
		return;

	var TARGET_LABELS = ['目标', 'target', '动作', 'action'];
	var KNOWN_TABLE_ORDER = ['filter', 'nat', 'mangle', 'raw'];
	var TARGET_OPTIONS = [
		{ value: '', label: '全部目标' },
		{ value: 'ACCEPT', label: 'ACCEPT' },
		{ value: 'DROP', label: 'DROP' },
		{ value: 'REJECT', label: 'REJECT' },
		{ value: 'OTHER', label: 'NAT/跳转' }
	];

	function tableDisplayName(raw) {
		var s = String(raw || '').trim();
		return s.replace(/^ipv[46]-/i, '') || s || 'Table';
	}

	function headerRowOf(tbl) {
		return tbl.querySelector(':scope > thead > tr')
			|| tbl.querySelector(':scope > .tr.table-titles')
			|| tbl.querySelector(':scope > .tr.cbi-section-table-titles')
			|| tbl.querySelector(':scope > tbody > tr.table-titles')
			|| tbl.querySelector(':scope > tbody > tr.cbi-section-table-titles')
			|| tbl.querySelector(':scope > tr.table-titles')
			|| tbl.querySelector(':scope > tr.cbi-section-table-titles');
	}

	function findTargetColIndex(tbl) {
		var row = headerRowOf(tbl);
		if (!row)
			return 2;
		var cells = row.children || [];
		for (var i = 0; i < cells.length; i++) {
			var label = normalizeText(cells[i].textContent).toLowerCase();
			if (label && TARGET_LABELS.indexOf(label) !== -1)
				return i;
		}
		return 2;
	}

	function rowHasTraffic(row) {
		var first = row && row.children && row.children[0];
		if (!first)
			return false;
		var valNode = first.querySelector && first.querySelector('[data-value]');
		if (valNode) {
			var raw = Number(valNode.getAttribute('data-value'));
			if (!isNaN(raw))
				return raw > 0;
		}
		var txt = normalizeText(first.textContent);
		var m = txt.match(/^([0-9]+(?:\.[0-9]+)?)/);
		return m ? parseFloat(m[1]) > 0 : false;
	}

	function getRowTarget(row, targetIdx) {
		var cell = row && row.children && row.children[targetIdx];
		if (!cell)
			return '';
		var raw = (cell.dataset && cell.dataset.mfTargetPill) || normalizeText(cell.textContent);
		return String(raw || '').trim().toUpperCase();
	}

	function targetMatches(targetUpper, filter) {
		if (!filter)
			return true;
		if (filter === 'OTHER')
			return targetUpper !== '' && targetUpper !== 'ACCEPT' && targetUpper !== 'DROP' && targetUpper !== 'REJECT';
		return targetUpper === filter;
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

	var subscriptions = [];

	function mountOnRoot(root) {
		if (!root || root.nodeType !== 1 || root._mfFwMounted)
			return;
		root._mfFwMounted = true;

		var state = {
			query: '',
			tableFilter: '',
			targetFilter: '',
			onlyTraffic: false,
			manualCollapsedTables: Object.create(null),
			manualCollapsedChains: Object.create(null),
			searchCollapsedTables: Object.create(null),
			searchCollapsedChains: Object.create(null),
			lastTableKeysSig: null
		};

		var controls = null;
		var searchInput = null;
		var clearBtn = null;
		var countBadge = null;
		var toggleAllBtn = null;
		var tableChipGroup = null;
		var targetChipGroup = null;
		var trafficChip = null;
		var resetBtn = null;

		function hasActiveFilter() {
			return state.query.length > 0
				|| state.tableFilter !== ''
				|| state.targetFilter !== ''
				|| state.onlyTraffic;
		}

		function resetSearchOverrides() {
			state.searchCollapsedTables = Object.create(null);
			state.searchCollapsedChains = Object.create(null);
		}

		function clearAllFilters() {
			state.query = '';
			state.tableFilter = '';
			state.targetFilter = '';
			state.onlyTraffic = false;
			resetSearchOverrides();
			if (searchInput)
				searchInput.value = '';
			syncFilterControlStates();
			applyAll();
		}

		function getPanels() {
			var tabs = Array.from(root.querySelectorAll('div[data-tab]'));
			return tabs.length ? tabs : [root];
		}

		function getActivePanel(panels) {
			if (panels.length === 1)
				return panels[0];
			for (var i = 0; i < panels.length; i++) {
				if (panels[i].getAttribute('data-tab-active') === 'true')
					return panels[i];
			}
			return panels[0];
		}

		function ensureControls() {
			if (controls && controls.parentNode)
				return;
			var hasTables = root.querySelector('[data-table], [data-chain], div[data-tab]');
			if (!hasTables)
				return;

			controls = document.createElement('div');
			controls.className = 'mf-fw-controls';

			var topRow = document.createElement('div');
			topRow.className = 'mf-fw-controls-top';

			/* A span avoids the mobile native-toolbar div:has(> button) reset. */
			var searchWrap = document.createElement('span');
			searchWrap.className = 'mf-fw-search-wrap';

			var searchIcon = document.createElement('span');
			searchIcon.className = 'mf-fw-search-icon';
			searchIcon.setAttribute('aria-hidden', 'true');
			searchIcon.appendChild(createSvgIcon(THEME_ICON_PATHS.search));

			searchInput = document.createElement('input');
			searchInput.type = 'search';
			searchInput.className = 'mf-fw-search';
			searchInput.placeholder = '链名、协议、端口或 IP';
			searchInput.setAttribute('aria-label', '搜索防火墙规则');
			searchInput.setAttribute('data-mf-slash-search', '1');
			searchInput.setAttribute('autocomplete', 'off');
			searchInput.setAttribute('spellcheck', 'false');

			clearBtn = document.createElement('button');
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

			var rightGroup = document.createElement('span');
			rightGroup.className = 'mf-fw-controls-actions';

			countBadge = document.createElement('span');
			countBadge.className = 'mf-pill mf-fw-count';
			countBadge.textContent = '0 规则';

			toggleAllBtn = document.createElement('button');
			toggleAllBtn.type = 'button';
			toggleAllBtn.className = 'mf-fw-action-btn mf-fw-toggle-all';
			toggleAllBtn.textContent = '全部收起';
			toggleAllBtn.setAttribute('aria-pressed', 'false');

			rightGroup.appendChild(countBadge);
			rightGroup.appendChild(toggleAllBtn);

			topRow.appendChild(searchWrap);
			topRow.appendChild(rightGroup);

			var filterRow = document.createElement('div');
			filterRow.className = 'mf-fw-controls-filters';

			tableChipGroup = document.createElement('span');
			tableChipGroup.className = 'mf-fw-chip-group mf-fw-seg';
			tableChipGroup.setAttribute('data-group', 'table');
			tableChipGroup.setAttribute('role', 'group');
			tableChipGroup.setAttribute('aria-label', '按表筛选');
			state.lastTableKeysSig = null;
			syncTableChips(getActivePanel(getPanels()));

			targetChipGroup = document.createElement('span');
			targetChipGroup.className = 'mf-fw-chip-group mf-fw-seg';
			targetChipGroup.setAttribute('data-group', 'target');
			targetChipGroup.setAttribute('role', 'group');
			targetChipGroup.setAttribute('aria-label', '按目标筛选');
			TARGET_OPTIONS.forEach(function(opt) {
				targetChipGroup.appendChild(createChip(opt.label, opt.value, opt.value === ''));
			});

			var extraGroup = document.createElement('span');
			extraGroup.className = 'mf-fw-chip-group mf-fw-chip-extra';

			trafficChip = createChip('仅看有流量', 'traffic', false, 'mf-fw-traffic-chip');

			resetBtn = document.createElement('button');
			resetBtn.type = 'button';
			resetBtn.className = 'mf-fw-reset-btn';
			resetBtn.textContent = '重置筛选';
			resetBtn.hidden = true;

			extraGroup.appendChild(trafficChip);
			extraGroup.appendChild(resetBtn);

			filterRow.appendChild(tableChipGroup);
			filterRow.appendChild(targetChipGroup);
			filterRow.appendChild(extraGroup);

			controls.appendChild(topRow);
			controls.appendChild(filterRow);

			/* Mount right below cbi-tabmenu (before the first tab panel) so desktop tabs & toolbar stay aligned */
			var firstTab = root.querySelector('div[data-tab]');
			var anchor = firstTab || root.querySelector('[data-table]');
			if (anchor && anchor.parentNode)
				anchor.parentNode.insertBefore(controls, anchor);
			else
				root.appendChild(controls);

			searchInput.addEventListener('input', function() {
				state.query = normalizeText(searchInput.value).toLowerCase();
				resetSearchOverrides();
				syncFilterControlStates();
				applyAll();
			});

			clearBtn.addEventListener('click', function() {
				state.query = '';
				searchInput.value = '';
				resetSearchOverrides();
				syncFilterControlStates();
				applyAll();
				if (searchInput.focus)
					searchInput.focus();
			});

			tableChipGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || '';
				state.tableFilter = (state.tableFilter === val) ? '' : val;
				resetSearchOverrides();
				syncFilterControlStates();
				applyAll();
			});

			targetChipGroup.addEventListener('click', function(ev) {
				var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
				if (!btn)
					return;
				var val = btn.getAttribute('data-value') || '';
				state.targetFilter = (state.targetFilter === val) ? '' : val;
				resetSearchOverrides();
				syncFilterControlStates();
				applyAll();
			});

			trafficChip.addEventListener('click', function() {
				state.onlyTraffic = !state.onlyTraffic;
				resetSearchOverrides();
				syncFilterControlStates();
				applyAll();
			});

			resetBtn.addEventListener('click', clearAllFilters);

			toggleAllBtn.addEventListener('click', function() {
				var panels = getPanels();
				var activePanel = getActivePanel(panels);
				var activeTables = Array.from(activePanel.querySelectorAll('[data-table]')).filter(function(t) {
					return t.getAttribute('data-mf-fw-hidden') !== '1';
				});
				if (!activeTables.length)
					return;

				var filtering = hasActiveFilter();
				var tMap = filtering ? state.searchCollapsedTables : state.manualCollapsedTables;
				var cMap = filtering ? state.searchCollapsedChains : state.manualCollapsedChains;

				var allCollapsed = activeTables.every(function(t) {
					return t.getAttribute('data-mf-collapsed') === '1';
				});
				var collapseNext = !allCollapsed;

				activeTables.forEach(function(tdiv) {
					var tKey = tdiv.getAttribute('data-table') || '';
					tMap[tKey] = collapseNext;
					if (!collapseNext) {
						var chains = tdiv.querySelectorAll('[data-chain]');
						for (var i = 0; i < chains.length; i++) {
							var cKey = tKey + '::' + (chains[i].getAttribute('data-chain') || '');
							cMap[cKey] = false;
						}
					}
				});
				applyAll(true);
			});
		}

		function syncFilterControlStates() {
			if (!controls)
				return;
			if (clearBtn)
				clearBtn.hidden = state.query.length === 0;
			if (resetBtn)
				resetBtn.hidden = !hasActiveFilter();
			if (trafficChip) {
				trafficChip.classList.toggle('is-active', state.onlyTraffic);
				trafficChip.setAttribute('aria-pressed', state.onlyTraffic ? 'true' : 'false');
			}
			if (tableChipGroup) {
				var tBtns = tableChipGroup.querySelectorAll('button.mf-fw-chip');
				for (var i = 0; i < tBtns.length; i++) {
					var tv = tBtns[i].getAttribute('data-value') || '';
					var tActive = state.tableFilter === tv;
					tBtns[i].classList.toggle('is-active', tActive);
					tBtns[i].setAttribute('aria-pressed', tActive ? 'true' : 'false');
				}
			}
			if (targetChipGroup) {
				var gBtns = targetChipGroup.querySelectorAll('button.mf-fw-chip');
				for (var j = 0; j < gBtns.length; j++) {
					var gv = gBtns[j].getAttribute('data-value') || '';
					var gActive = state.targetFilter === gv;
					gBtns[j].classList.toggle('is-active', gActive);
					gBtns[j].setAttribute('aria-pressed', gActive ? 'true' : 'false');
				}
			}
		}

		function syncTableChips(activePanel) {
			if (!tableChipGroup || !activePanel)
				return;
			var tdivs = Array.from(activePanel.querySelectorAll('[data-table]'));
			var seen = Object.create(null);
			var names = [];
			tdivs.forEach(function(tdiv) {
				var disp = tableDisplayName(tdiv.getAttribute('data-table'));
				var lower = disp.toLowerCase();
				if (!seen[lower]) {
					seen[lower] = true;
					names.push({ lower: lower, label: disp });
				}
			});
			names.sort(function(a, b) {
				var ai = KNOWN_TABLE_ORDER.indexOf(a.lower);
				var bi = KNOWN_TABLE_ORDER.indexOf(b.lower);
				if (ai === -1 && bi === -1)
					return a.lower < b.lower ? -1 : (a.lower > b.lower ? 1 : 0);
				if (ai === -1) return 1;
				if (bi === -1) return -1;
				return ai - bi;
			});

			var sig = names.map(function(n) { return n.lower; }).join('|');
			if (sig === state.lastTableKeysSig)
				return;
			state.lastTableKeysSig = sig;

			/* Build off DOM, then publish the entire group in one mutation. */
			var chips = document.createDocumentFragment();
			chips.appendChild(createChip('全部表', '', state.tableFilter === ''));
			names.forEach(function(n) {
				chips.appendChild(createChip(n.label, n.lower, state.tableFilter === n.lower));
			});
			tableChipGroup.replaceChildren(chips);
		}

		function enhanceTableHeader(tdiv) {
			var h3 = tdiv.querySelector(':scope > h3');
			if (!h3 || h3.getAttribute('data-mf-fw-table-head') === '1')
				return h3;

			setAttrIfChanged(h3, 'data-mf-fw-table-head', '1');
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

			function toggleTable() {
				var tKey = tdiv.getAttribute('data-table') || '';
				var map = hasActiveFilter() ? state.searchCollapsedTables : state.manualCollapsedTables;
				var currentlyCollapsed = tdiv.getAttribute('data-mf-collapsed') === '1';
				map[tKey] = !currentlyCollapsed;
				applyAll(true);
			}

			h3.addEventListener('click', toggleTable);
			h3.addEventListener('keydown', function(ev) {
				if (!ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) {
					ev.preventDefault();
					toggleTable();
				}
			});
			return h3;
		}

		function enhanceChainHeader(tdiv, cdiv) {
			var h4 = cdiv.querySelector(':scope > h4');
			if (!h4)
				return null;
			if (!h4.classList.contains('mf-fw-chain-head')) {
				h4.classList.add('mf-fw-chain-head');
				h4.setAttribute('role', 'button');
				h4.setAttribute('tabindex', '0');
				h4.setAttribute('aria-expanded', 'true');
			}
			if (h4._mfFwChainBound)
				return h4;
			h4._mfFwChainBound = true;

			function toggleChain(ev) {
				if (ev && ev.target && ev.target.closest && ev.target.closest('.jump, .references, .cbi-tooltip, a, button'))
					return;
				var tKey = tdiv.getAttribute('data-table') || '';
				var cKey = tKey + '::' + (cdiv.getAttribute('data-chain') || '');
				var map = hasActiveFilter() ? state.searchCollapsedChains : state.manualCollapsedChains;
				var currentlyCollapsed = cdiv.getAttribute('data-mf-collapsed') === '1';
				map[cKey] = !currentlyCollapsed;
				applyAll(true);
			}

			h4.addEventListener('click', toggleChain);
			h4.addEventListener('keydown', function(ev) {
				if (ev.target === h4 && !ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) {
					ev.preventDefault();
					toggleChain(ev);
				}
			});
			return h4;
		}

		function ensureEmptyBanner(panel) {
			var banner = panel.querySelector(':scope > .mf-fw-empty-state');
			if (banner)
				return banner;
			banner = document.createElement('div');
			banner.className = 'mf-fw-empty-state';
			banner.hidden = true;

			var msg = document.createElement('span');
			msg.textContent = '未找到匹配的防火墙规则';

			var btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'mf-fw-reset-btn';
			btn.textContent = '重置筛选';
			btn.addEventListener('click', clearAllFilters);

			banner.appendChild(msg);
			banner.appendChild(btn);
			panel.appendChild(banner);
			return banner;
		}

		function applyPanel(panel, tokens, filtering, hideEmptyNative, animate) {
			var tdivs = Array.from(panel.querySelectorAll('[data-table]'));
			var stats = {
				totalTables: tdivs.length,
				visibleTables: 0,
				totalChains: 0,
				visibleChains: 0,
				totalRules: 0,
				matchedRules: 0,
				allVisibleCollapsed: true
			};

			tdivs.forEach(function(tdiv) {
				var h3 = enhanceTableHeader(tdiv);
				var tKey = tdiv.getAttribute('data-table') || '';
				var tDisp = tableDisplayName(tKey);
				var tLower = tDisp.toLowerCase();
				var tableAllowed = !state.tableFilter || tLower === state.tableFilter;

				var cdivs = Array.from(tdiv.querySelectorAll('[data-chain]'));
				var tTotalChains = 0;
				var tVisibleChains = 0;
				var tTotalRules = 0;
				var tMatchedRules = 0;

				cdivs.forEach(function(cdiv) {
					var h4 = enhanceChainHeader(tdiv, cdiv);
					var cName = cdiv.getAttribute('data-chain') || '';
					var cKey = tKey + '::' + cName;
					var isNativeEmptyHidden = hideEmptyNative && cdiv.getAttribute('data-empty') === 'true';

					var tbl = cdiv.querySelector('table.table, .table');
					var targetIdx = tbl ? findTargetColIndex(tbl) : 2;
					var rows = tbl
						? Array.from(tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr')).filter(function(r) {
							return !r.classList.contains('table-titles')
								&& !r.classList.contains('cbi-section-table-titles')
								&& !r.classList.contains('placeholder');
						})
						: [];

					tTotalChains++;
					stats.totalChains++;

					var chainMatched = 0;
					var prefix = (tDisp + ' ' + cName).toLowerCase();

					rows.forEach(function(row) {
						tTotalRules++;
						stats.totalRules++;

						var ok = tableAllowed;
						if (ok && state.targetFilter)
							ok = targetMatches(getRowTarget(row, targetIdx), state.targetFilter);
						if (ok && state.onlyTraffic)
							ok = rowHasTraffic(row);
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
							removeAttrIfPresent(row, 'data-mf-fw-row-hidden');
							chainMatched++;
							tMatchedRules++;
							stats.matchedRules++;
						} else {
							setAttrIfChanged(row, 'data-mf-fw-row-hidden', '1');
						}
					});

					var emptyChainOk = false;
					if (rows.length === 0 && tableAllowed && !state.targetFilter && !state.onlyTraffic && !isNativeEmptyHidden) {
						if (!tokens.length) {
							emptyChainOk = true;
						} else {
							emptyChainOk = true;
							for (var m = 0; m < tokens.length; m++) {
								if (prefix.indexOf(tokens[m]) === -1) {
									emptyChainOk = false;
									break;
								}
							}
						}
					}

					var chainVisible = filtering
						? (tableAllowed && (chainMatched > 0 || emptyChainOk))
						: !isNativeEmptyHidden;

					if (filtering && !chainVisible)
						setAttrIfChanged(cdiv, 'data-mf-fw-hidden', '1');
					else
						removeAttrIfPresent(cdiv, 'data-mf-fw-hidden');

					if (chainVisible) {
						tVisibleChains++;
						stats.visibleChains++;
					}

					var cCollapsed = filtering
						? !!state.searchCollapsedChains[cKey]
						: !!state.manualCollapsedChains[cKey];
					setStatusCardCollapsed(cdiv, h4, cCollapsed, animate);
				});

				var tableVisible = filtering
					? (tableAllowed && tVisibleChains > 0)
					: true;
				if (!tableVisible)
					setAttrIfChanged(tdiv, 'data-mf-fw-hidden', '1');
				else
					removeAttrIfPresent(tdiv, 'data-mf-fw-hidden');

				var tCollapsed = filtering
					? !!state.searchCollapsedTables[tKey]
					: !!state.manualCollapsedTables[tKey];
				setStatusCardCollapsed(tdiv, h3, tCollapsed, animate);
				if (h3) {
					var meta = h3.querySelector('.mf-fw-table-meta');
					if (meta) {
						var metaText = filtering
							? ('命中 ' + tVisibleChains + '/' + tTotalChains + ' 链 · ' + tMatchedRules + ' 规则')
							: (tTotalChains + ' 链 · ' + tTotalRules + ' 规则');
						setTextIfChanged(meta, metaText);
						meta.classList.toggle('tone-info', filtering);
					}
				}

				if (tableVisible) {
					stats.visibleTables++;
					if (!tCollapsed)
						stats.allVisibleCollapsed = false;
				}
			});

			if (tdivs.length > 0) {
				var banner = ensureEmptyBanner(panel);
				banner.hidden = !(filtering && stats.visibleTables === 0);
			}
			return stats;
		}

		function applyAll(animate) {
			ensureControls();
			var panels = getPanels();
			var activePanel = getActivePanel(panels);
			syncTableChips(activePanel);
			syncFilterControlStates();

			var filtering = hasActiveFilter();
			var tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];
			var hideEmptyNative = !!root.querySelector('[data-hide-empty="true"]');

			var activeStats = null;
			for (var i = 0; i < panels.length; i++) {
				var s = applyPanel(panels[i], tokens, filtering, hideEmptyNative, animate === true);
				if (panels[i] === activePanel)
					activeStats = s;
			}

			if (activeStats && countBadge) {
				var summary = filtering
					? ('命中 ' + activeStats.matchedRules + ' / ' + activeStats.totalRules + ' 规则')
					: (activeStats.totalTables + ' 表 · ' + activeStats.totalChains + ' 链 · ' + activeStats.totalRules + ' 规则');
				setTextIfChanged(countBadge, summary);
				countBadge.classList.toggle('tone-info', filtering);
			}

			if (activeStats && toggleAllBtn) {
				var allCollapsed = activeStats.visibleTables > 0 && activeStats.allVisibleCollapsed;
				setTextIfChanged(toggleAllBtn, allCollapsed ? '全部展开' : '全部收起');
				setAttrIfChanged(toggleAllBtn, 'aria-pressed', allCollapsed ? 'true' : 'false');
			}
		}

		/* Auto-expand destination table & chain before native jump link scrolls */
		root.addEventListener('click', function(ev) {
			var jump = ev.target && ev.target.closest ? ev.target.closest('span.jump') : null;
			if (jump) {
				var srcTable = jump.closest ? jump.closest('[data-table]') : null;
				var tableAttr = srcTable ? (srcTable.getAttribute('data-table') || '') : '';
				var chainName = normalizeText(jump.textContent);
				if (tableAttr && chainName) {
					var targetId = 'rule_' + tableAttr.toLowerCase() + '_' + chainName;
					var elem = document.getElementById ? document.getElementById(targetId) : null;
					var targetChain = elem && elem.closest ? elem.closest('[data-chain]') : null;
					var targetTable = targetChain && targetChain.closest ? targetChain.closest('[data-table]') : null;
					var filtering = hasActiveFilter();
					if (targetTable) {
						var tk = targetTable.getAttribute('data-table') || '';
						(filtering ? state.searchCollapsedTables : state.manualCollapsedTables)[tk] = false;
					}
					if (targetChain) {
						var ck = tableAttr + '::' + (targetChain.getAttribute('data-chain') || '');
						(filtering ? state.searchCollapsedChains : state.manualCollapsedChains)[ck] = false;
					}
					if (targetTable || targetChain)
						applyAll();
				}
				return;
			}

			/* Sync when user switches IPv4/IPv6 tabs or clicks native Hide empty chains */
			var tabOrHide = ev.target && ev.target.closest
				? ev.target.closest('.cbi-tabmenu a, .cbi-tabmenu li, [data-hide-empty]')
				: null;
			if (tabOrHide) {
				setTimeout(applyAll, 0);
			}
		}, true);

		applyAll();
		var pending = false;
		subscriptions.push({ root: root, schedule: function(records) {
			if (pending || !records.some(function(record) {
				var node = record.target;
				var inCard = node === root;
				while (node && node !== root) {
					if (node.classList && node.classList.contains('mf-fw-controls'))
						return false;
					if (node.hasAttribute && (node.hasAttribute('data-table') || node.hasAttribute('data-chain')))
						inCard = true;
					node = node.parentNode;
				}
				var addsSection = Array.from(record.addedNodes || []).some(function(added) {
					return added.nodeType === 1 && ((added.hasAttribute && added.hasAttribute('data-table'))
						|| (added.querySelector && added.querySelector('[data-table]')));
				});
				return node === root && (((inCard || addsSection) && (record.type === 'childList'
					|| record.type === 'characterData'))
					|| record.attributeName === 'data-tab-active'
					|| record.attributeName === 'data-hide-empty');
			}))
				return;
			pending = true;
			requestAnimationFrame(function() {
				pending = false;
				applyAll();
			});
		} });
	}

	observeLuciContainers(function(target) {
		if (subscriptions.some(function(sub) {
			for (var node = target; node; node = node.parentNode)
				if (node === sub.root) return true;
			return false;
		})) return;
		mountOnRoot(target);
	}, function(records) {
		subscriptions = subscriptions.filter(function(sub) { return sub.root.isConnected !== false; });
		subscriptions.forEach(function(sub) { sub.schedule(records); });
	});
}

if (typeof window !== 'undefined' && window.__mfThemeRuntime && typeof window.__mfThemeRuntime.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('firewall-status', mountThemeFirewallStatus);
