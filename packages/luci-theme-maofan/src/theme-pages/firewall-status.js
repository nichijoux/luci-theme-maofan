function mountThemeFirewallStatus(observeLuciContainers) {
	/* Status → Firewall (iptables / nftables): collapsible cards + multi-facet search/filter bar. */
	const rt = typeof window !== 'undefined' && window.__mfThemeRuntime;
	const {
		normalizeText: norm, setAttrIfChanged: setAttr, removeAttrIfPresent: rmAttr,
		setTextIfChanged: setText, setStatusCardCollapsed: setCollapsed,
		createSvgIcon: svgIcon, THEME_ICON_PATHS: ICONS
	} = rt || {
		normalizeText, setAttrIfChanged, removeAttrIfPresent,
		setTextIfChanged, setStatusCardCollapsed, createSvgIcon, THEME_ICON_PATHS
	};

	const page = rt?.resolvePage ? rt.resolvePage() : document.body?.getAttribute('data-page') || '';
	if (!/^admin-status-(?:iptables|nftables)/.test(page)) return;

	const TARGET_LABELS = ['目标', 'target', '动作', 'action'];
	const KNOWN_TABLE_ORDER = ['filter', 'nat', 'mangle', 'raw'];
	const TARGET_OPTIONS = [
		['', '全部目标'], ['ACCEPT', 'ACCEPT'], ['DROP', 'DROP'], ['REJECT', 'REJECT'], ['OTHER', 'NAT/跳转']
	];
	const HEADER_ROW_SEL = ':scope > thead > tr, :scope > .tr.table-titles, :scope > .tr.cbi-section-table-titles,'
		+ ' :scope > tbody > tr.table-titles, :scope > tbody > tr.cbi-section-table-titles,'
		+ ' :scope > tr.table-titles, :scope > tr.cbi-section-table-titles';
	const DOM_PROPS = { className: 1, type: 1, value: 1, hidden: 1, title: 1, placeholder: 1 };
	let subscriptions = [];

	function el(tag, clsOrProps, children) {
		const node = document.createElement(tag);
		if (typeof clsOrProps === 'string') {
			node.className = clsOrProps;
		} else if (clsOrProps) {
			for (const [k, v] of Object.entries(clsOrProps)) {
				if (v == null || v === false) continue;
				if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
				else if (DOM_PROPS[k]) node[k] = v;
				else node.setAttribute(k, String(v));
			}
		}
		if (typeof children === 'string') node.textContent = children;
		else if (Array.isArray(children)) children.forEach(c => c && node.appendChild(c));
		else if (children) node.appendChild(children);
		return node;
	}

	const setAttrFlag = (node, attr, on) => on ? setAttr(node, attr, '1') : rmAttr(node, attr);
	const matchesTokens = (hay, tokens) => tokens.every(tok => hay.includes(tok));
	const setActiveBtn = (node, on) => {
		node.classList.toggle('is-active', on);
		node.setAttribute('aria-pressed', String(on));
	};
	const tableDisplayName = raw => {
		const s = String(raw || '').trim();
		return s.replace(/^ipv[46]-/i, '') || s || 'Table';
	};
	const setButtonRole = (node, cls) => {
		node.classList.add(cls);
		node.setAttribute('role', 'button');
		node.setAttribute('tabindex', '0');
		node.setAttribute('aria-expanded', 'true');
	};
	const createChip = (label, value, active, extra) => el('button', {
		type: 'button',
		className: `mf-fw-chip${extra ? ` ${extra}` : ''}${active ? ' is-active' : ''}`,
		'data-value': value, 'aria-pressed': String(active)
	}, label);
	const chipGroup = (group, label, kids) => el('span', {
		className: 'mf-fw-chip-group mf-fw-seg', 'data-group': group, role: 'group', 'aria-label': label
	}, kids);
	const syncChipGroup = (group, cur) =>
		group?.querySelectorAll('button.mf-fw-chip').forEach(b => setActiveBtn(b, cur === (b.getAttribute('data-value') || '')));

	function findTargetColIndex(tbl) {
		const row = tbl.querySelector(HEADER_ROW_SEL);
		if (!row) return 2;
		const cells = row.children || [];
		for (let i = 0; i < cells.length; i++) {
			const label = norm(cells[i].textContent).toLowerCase();
			if (label && TARGET_LABELS.includes(label)) return i;
		}
		return 2;
	}

	function rowHasTraffic(row) {
		const first = row?.children?.[0];
		if (!first) return false;
		const valNode = first.querySelector?.('[data-value]');
		if (valNode) {
			const raw = Number(valNode.getAttribute('data-value'));
			if (!isNaN(raw)) return raw > 0;
		}
		const m = norm(first.textContent).match(/^([0-9]+(?:\.[0-9]+)?)/);
		return m ? parseFloat(m[1]) > 0 : false;
	}

	function getRowTarget(row, idx) {
		const cell = row?.children?.[idx];
		return cell ? String(cell.dataset?.mfTargetPill || norm(cell.textContent) || '').trim().toUpperCase() : '';
	}

	function targetMatches(targetUpper, filter) {
		if (!filter) return true;
		return filter === 'OTHER'
			? targetUpper !== '' && targetUpper !== 'ACCEPT' && targetUpper !== 'DROP' && targetUpper !== 'REJECT'
			: targetUpper === filter;
	}

	function mountOnRoot(root) {
		if (!root || root.nodeType !== 1 || root._mfFwMounted) return;
		root._mfFwMounted = true;

		const state = {
			query: '', tableFilter: '', targetFilter: '', onlyTraffic: false,
			manualCollapsedTables: Object.create(null), manualCollapsedChains: Object.create(null),
			searchCollapsedTables: Object.create(null), searchCollapsedChains: Object.create(null),
			lastTableKeysSig: null
		};
		let controls, searchInput, clearBtn, countBadge, toggleAllBtn, tableChipGroup, targetChipGroup, trafficChip, resetBtn;

		const hasActiveFilter = () =>
			state.query.length > 0 || state.tableFilter !== '' || state.targetFilter !== '' || state.onlyTraffic;
		const collapseMaps = () => hasActiveFilter()
			? [state.searchCollapsedTables, state.searchCollapsedChains]
			: [state.manualCollapsedTables, state.manualCollapsedChains];
		const getPanels = () => {
			const tabs = Array.from(root.querySelectorAll('div[data-tab]'));
			return tabs.length ? tabs : [root];
		};
		const getActivePanel = panels =>
			panels.find(p => p.getAttribute('data-tab-active') === 'true') || panels[0];

		function updateFilter() {
			state.searchCollapsedTables = Object.create(null);
			state.searchCollapsedChains = Object.create(null);
			syncFilterControlStates();
			applyAll();
		}

		function clearAllFilters() {
			state.query = state.tableFilter = state.targetFilter = '';
			state.onlyTraffic = false;
			if (searchInput) searchInput.value = '';
			updateFilter();
		}

		function bindChipFilter(group, key) {
			group.addEventListener('click', ev => {
				const chip = ev.target?.closest?.('button.mf-fw-chip');
				if (!chip) return;
				const val = chip.getAttribute('data-value') || '';
				state[key] = state[key] === val ? '' : val;
				updateFilter();
			});
		}

		function ensureControls() {
			if (controls?.parentNode || !root.querySelector('[data-table], [data-chain], div[data-tab]')) return;

			searchInput = el('input', {
				type: 'search', className: 'mf-fw-search',
				placeholder: '搜索表、链名、目标、协议、端口、IP、注释...',
				'aria-label': '搜索防火墙规则', autocomplete: 'off', spellcheck: 'false',
				on: { input: () => { state.query = norm(searchInput.value).toLowerCase(); updateFilter(); } }
			});
			clearBtn = el('button', {
				type: 'button', className: 'mf-fw-search-clear', 'aria-label': '清除搜索',
				title: '清除搜索', hidden: true,
				on: { click: () => { state.query = searchInput.value = ''; updateFilter(); searchInput.focus?.(); } }
			}, '×');
			countBadge = el('span', 'mf-pill mf-fw-count', '0 规则');
			toggleAllBtn = el('button', {
				type: 'button', className: 'mf-fw-action-btn mf-fw-toggle-all', 'aria-pressed': 'false',
				on: { click: onToggleAll }
			}, '全部收起');

			/* Spans avoid the mobile native-toolbar div:has(> button) reset. */
			tableChipGroup = chipGroup('table', '按表筛选');
			state.lastTableKeysSig = null;
			syncTableChips(getActivePanel(getPanels()));

			targetChipGroup = chipGroup('target', '按目标筛选',
				TARGET_OPTIONS.map(([v, label]) => createChip(label, v, v === '')));

			trafficChip = createChip('仅看有流量', 'traffic', false, 'mf-fw-traffic-chip');
			trafficChip.addEventListener('click', () => { state.onlyTraffic = !state.onlyTraffic; updateFilter(); });
			resetBtn = el('button', {
				type: 'button', className: 'mf-fw-reset-btn', hidden: true, on: { click: clearAllFilters }
			}, '重置过滤');

			controls = el('div', 'mf-fw-controls', [
				el('div', 'mf-fw-controls-top', [
					el('span', 'mf-fw-search-wrap', [
						el('span', { className: 'mf-fw-search-icon', 'aria-hidden': 'true' }, svgIcon(ICONS.search)),
						searchInput, clearBtn
					]),
					el('span', 'mf-fw-controls-actions', [countBadge, toggleAllBtn])
				]),
				el('div', 'mf-fw-controls-filters', [
					tableChipGroup, targetChipGroup,
					el('span', 'mf-fw-chip-group mf-fw-chip-extra', [trafficChip, resetBtn])
				])
			]);

			const anchor = root.querySelector('div[data-tab]') || root.querySelector('[data-table]');
			if (anchor?.parentNode) anchor.parentNode.insertBefore(controls, anchor);
			else root.appendChild(controls);

			bindChipFilter(tableChipGroup, 'tableFilter');
			bindChipFilter(targetChipGroup, 'targetFilter');
		}

		function onToggleAll() {
			const activeTables = Array.from(getActivePanel(getPanels()).querySelectorAll('[data-table]'))
				.filter(t => t.getAttribute('data-mf-fw-hidden') !== '1');
			if (!activeTables.length) return;
			const [tMap, cMap] = collapseMaps();
			const collapseNext = !activeTables.every(t => t.getAttribute('data-mf-collapsed') === '1');
			activeTables.forEach(tdiv => {
				const tKey = tdiv.getAttribute('data-table') || '';
				tMap[tKey] = collapseNext;
				if (!collapseNext)
					tdiv.querySelectorAll('[data-chain]').forEach(c => { cMap[`${tKey}::${c.getAttribute('data-chain') || ''}`] = false; });
			});
			applyAll(true);
		}

		function syncFilterControlStates() {
			if (!controls) return;
			clearBtn.hidden = !state.query.length;
			resetBtn.hidden = !hasActiveFilter();
			setActiveBtn(trafficChip, state.onlyTraffic);
			syncChipGroup(tableChipGroup, state.tableFilter);
			syncChipGroup(targetChipGroup, state.targetFilter);
		}

		function syncTableChips(activePanel) {
			if (!tableChipGroup || !activePanel) return;
			const seen = Object.create(null), names = [];
			activePanel.querySelectorAll('[data-table]').forEach(tdiv => {
				const disp = tableDisplayName(tdiv.getAttribute('data-table')), lower = disp.toLowerCase();
				if (!seen[lower]) { seen[lower] = true; names.push({ lower, label: disp }); }
			});
			names.sort((a, b) => {
				const ai = KNOWN_TABLE_ORDER.indexOf(a.lower), bi = KNOWN_TABLE_ORDER.indexOf(b.lower);
				if (ai === -1 && bi === -1) return a.lower < b.lower ? -1 : (a.lower > b.lower ? 1 : 0);
				return ai === -1 ? 1 : bi === -1 ? -1 : ai - bi;
			});

			const sig = names.map(n => n.lower).join('|');
			if (sig === state.lastTableKeysSig) return;
			state.lastTableKeysSig = sig;

			/* Build off DOM, then publish the entire group in one mutation. */
			const chips = document.createDocumentFragment();
			chips.appendChild(createChip('全部表', '', state.tableFilter === ''));
			names.forEach(n => chips.appendChild(createChip(n.label, n.lower, state.tableFilter === n.lower)));
			tableChipGroup.replaceChildren(chips);
		}

		function enhanceTableHeader(tdiv) {
			const h3 = tdiv.querySelector(':scope > h3');
			if (!h3 || h3.dataset?.mfFwTableHead === '1') return h3;
			h3.dataset = h3.dataset || {};
			h3.dataset.mfFwTableHead = '1';
			setButtonRole(h3, 'mf-fw-table-head');

			const titleText = norm(h3.textContent);
			h3.textContent = '';
			[
				el('span', { className: 'mf-fw-chevron', 'aria-hidden': 'true' }, svgIcon(ICONS.chevron)),
				el('span', 'mf-fw-table-title', titleText),
				el('span', 'mf-pill mf-fw-table-meta')
			].forEach(n => h3.appendChild(n));

			const toggleTable = () => {
				collapseMaps()[0][tdiv.getAttribute('data-table') || ''] = tdiv.getAttribute('data-mf-collapsed') !== '1';
				applyAll(true);
			};
			h3.addEventListener('click', toggleTable);
			h3.addEventListener('keydown', ev => {
				if (!ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); toggleTable(); }
			});
			return h3;
		}

		function enhanceChainHeader(tdiv, cdiv) {
			const h4 = cdiv.querySelector(':scope > h4');
			if (!h4) return null;
			if (!h4.classList.contains('mf-fw-chain-head')) setButtonRole(h4, 'mf-fw-chain-head');
			if (h4._mfFwChainBound) return h4;
			h4._mfFwChainBound = true;

			const toggleChain = ev => {
				if (ev?.target?.closest?.('.jump, .references, .cbi-tooltip, a, button')) return;
				const cKey = `${tdiv.getAttribute('data-table') || ''}::${cdiv.getAttribute('data-chain') || ''}`;
				collapseMaps()[1][cKey] = cdiv.getAttribute('data-mf-collapsed') !== '1';
				applyAll(true);
			};
			h4.addEventListener('click', toggleChain);
			h4.addEventListener('keydown', ev => {
				if (ev.target === h4 && !ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) {
					ev.preventDefault();
					toggleChain(ev);
				}
			});
			return h4;
		}

		function ensureEmptyBanner(panel) {
			return panel.querySelector(':scope > .mf-fw-empty-state') || panel.appendChild(
				el('div', { className: 'mf-fw-empty-state', hidden: true }, [
					el('span', null, '未找到匹配的防火墙规则'),
					el('button', { type: 'button', className: 'mf-fw-reset-btn', on: { click: clearAllFilters } }, '重置过滤')
				])
			);
		}

		function applyPanel(panel, tokens, filtering, hideEmptyNative, animate) {
			const tdivs = Array.from(panel.querySelectorAll('[data-table]'));
			const [tMap, cMap] = collapseMaps();
			const stats = {
				totalTables: tdivs.length, visibleTables: 0, totalChains: 0, visibleChains: 0,
				totalRules: 0, matchedRules: 0, allVisibleCollapsed: true
			};

			tdivs.forEach(tdiv => {
				const h3 = enhanceTableHeader(tdiv);
				const tKey = tdiv.getAttribute('data-table') || '';
				const tDisp = tableDisplayName(tKey);
				const tableAllowed = !state.tableFilter || tDisp.toLowerCase() === state.tableFilter;
				let tTotalChains = 0, tVisibleChains = 0, tTotalRules = 0, tMatchedRules = 0;

				tdiv.querySelectorAll('[data-chain]').forEach(cdiv => {
					const h4 = enhanceChainHeader(tdiv, cdiv);
					const cName = cdiv.getAttribute('data-chain') || '', cKey = `${tKey}::${cName}`;
					const isNativeEmptyHidden = hideEmptyNative && cdiv.getAttribute('data-empty') === 'true';
					const tbl = cdiv.querySelector('table.table, .table');
					const targetIdx = tbl ? findTargetColIndex(tbl) : 2;
					const rows = tbl ? Array.from(tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr'))
						.filter(r => !r.classList.contains('table-titles')
							&& !r.classList.contains('cbi-section-table-titles')
							&& !r.classList.contains('placeholder')) : [];

					tTotalChains++; stats.totalChains++;
					let chainMatched = 0;
					const prefix = `${tDisp} ${cName}`.toLowerCase();

					rows.forEach(row => {
						tTotalRules++; stats.totalRules++;
						const ok = tableAllowed
							&& (!state.targetFilter || targetMatches(getRowTarget(row, targetIdx), state.targetFilter))
							&& (!state.onlyTraffic || rowHasTraffic(row))
							&& (!tokens.length || matchesTokens(`${prefix} ${norm(row.textContent).toLowerCase()}`, tokens));
						setAttrFlag(row, 'data-mf-fw-row-hidden', !ok);
						if (ok) { chainMatched++; tMatchedRules++; stats.matchedRules++; }
					});

					const emptyChainOk = !rows.length && tableAllowed && !state.targetFilter && !state.onlyTraffic
						&& !isNativeEmptyHidden && (!tokens.length || matchesTokens(prefix, tokens));
					const chainVisible = filtering ? (tableAllowed && (chainMatched > 0 || emptyChainOk)) : !isNativeEmptyHidden;
					setAttrFlag(cdiv, 'data-mf-fw-hidden', filtering && !chainVisible);
					if (chainVisible) { tVisibleChains++; stats.visibleChains++; }
					setCollapsed(cdiv, h4, !!cMap[cKey], animate);
				});

				const tableVisible = !filtering || (tableAllowed && tVisibleChains > 0);
				setAttrFlag(tdiv, 'data-mf-fw-hidden', !tableVisible);

				const tCollapsed = !!tMap[tKey];
				setCollapsed(tdiv, h3, tCollapsed, animate);
				const meta = h3?.querySelector('.mf-fw-table-meta');
				if (meta) {
					setText(meta, filtering
						? `命中 ${tVisibleChains}/${tTotalChains} 链 · ${tMatchedRules} 规则`
						: `${tTotalChains} 链 · ${tTotalRules} 规则`);
					meta.classList.toggle('tone-info', filtering);
				}

				if (tableVisible) {
					stats.visibleTables++;
					if (!tCollapsed) stats.allVisibleCollapsed = false;
				}
			});

			if (tdivs.length) ensureEmptyBanner(panel).hidden = !(filtering && stats.visibleTables === 0);
			return stats;
		}

		function applyAll(animate) {
			ensureControls();
			const panels = getPanels(), activePanel = getActivePanel(panels);
			syncTableChips(activePanel);
			syncFilterControlStates();

			const filtering = hasActiveFilter();
			const tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];
			const hideEmptyNative = !!root.querySelector('[data-hide-empty="true"]');
			let activeStats = null;
			for (const panel of panels) {
				const s = applyPanel(panel, tokens, filtering, hideEmptyNative, animate === true);
				if (panel === activePanel) activeStats = s;
			}

			if (activeStats && countBadge) {
				setText(countBadge, filtering
					? `命中 ${activeStats.matchedRules} / ${activeStats.totalRules} 规则`
					: `${activeStats.totalTables} 表 · ${activeStats.totalChains} 链 · ${activeStats.totalRules} 规则`);
				countBadge.classList.toggle('tone-info', filtering);
			}
			if (activeStats && toggleAllBtn) {
				const allCollapsed = activeStats.visibleTables > 0 && activeStats.allVisibleCollapsed;
				setText(toggleAllBtn, allCollapsed ? '全部展开' : '全部收起');
				setAttr(toggleAllBtn, 'aria-pressed', String(allCollapsed));
			}
		}

		/* Auto-expand destination table & chain before native jump link scrolls, or sync tab/hide-empty toggles */
		root.addEventListener('click', ev => {
			const target = ev.target?.closest ? ev.target : null;
			const jump = target?.closest('span.jump');
			if (jump) {
				const tableAttr = jump.closest('[data-table]')?.getAttribute('data-table') || '';
				const chainName = norm(jump.textContent);
				if (tableAttr && chainName) {
					const elem = document.getElementById?.(`rule_${tableAttr.toLowerCase()}_${chainName}`);
					const targetChain = elem?.closest?.('[data-chain]');
					const targetTable = targetChain?.closest?.('[data-table]');
					const [tMap, cMap] = collapseMaps();
					if (targetTable) tMap[targetTable.getAttribute('data-table') || ''] = false;
					if (targetChain) cMap[`${tableAttr}::${targetChain.getAttribute('data-chain') || ''}`] = false;
					if (targetTable || targetChain) applyAll();
				}
				return;
			}
			if (target?.closest('.cbi-tabmenu a, .cbi-tabmenu li, [data-hide-empty]'))
				setTimeout(applyAll, 0);
		}, true);

		applyAll();
		let pending = false;
		subscriptions.push({ root, schedule: records => {
			if (pending || !records.some(record => {
				let node = record.target, inCard = node === root;
				while (node && node !== root) {
					if (node.classList?.contains('mf-fw-controls')) return false;
					if (node.hasAttribute?.('data-table') || node.hasAttribute?.('data-chain')) inCard = true;
					node = node.parentNode;
				}
				const addsSection = Array.from(record.addedNodes || []).some(added =>
					added.nodeType === 1 && (added.hasAttribute?.('data-table') || added.querySelector?.('[data-table]')));
				return node === root && (((inCard || addsSection) && (record.type === 'childList' || record.type === 'characterData'))
					|| record.attributeName === 'data-tab-active' || record.attributeName === 'data-hide-empty');
			})) return;
			pending = true;
			requestAnimationFrame(() => { pending = false; applyAll(); });
		} });
	}

	observeLuciContainers(target => {
		if (subscriptions.some(sub => {
			for (let node = target; node; node = node.parentNode) if (node === sub.root) return true;
			return false;
		})) return;
		mountOnRoot(target);
	}, records => {
		subscriptions = subscriptions.filter(sub => sub.root.isConnected !== false);
		subscriptions.forEach(sub => sub.schedule(records));
	});
}

if (typeof window !== 'undefined' && typeof window.__mfThemeRuntime?.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('firewall-status', mountThemeFirewallStatus);
