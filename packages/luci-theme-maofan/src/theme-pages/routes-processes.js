function mountThemeRoutesAndProcesses(observeLuciContainers) {
	/* Status → Routes & Status → Processes: collapsible cards + real-time search & segmented filters. */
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
	if (page !== 'admin-status-routes' && page !== 'admin-status-processes') return;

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
	const setActiveBtn = (node, on) => { node.classList.toggle('is-active', on); node.setAttribute('aria-pressed', String(on)); };
	const createChip = (label, value, active, extra) => el('button', {
		type: 'button',
		className: `mf-fw-chip${extra ? ` ${extra}` : ''}${active ? ' is-active' : ''}`,
		'data-value': value, 'aria-pressed': String(active)
	}, label);
	const segGroup = (name, kids) => el('div', { className: 'mf-fw-chip-group mf-fw-seg', 'data-group': name }, kids);
	const fillChips = (group, allLabel, items, cur, hideSingle) => {
		group.textContent = '';
		const hide = hideSingle && items.length <= 1;
		group.hidden = !!hide;
		if (hide) return;
		group.appendChild(createChip(allLabel, '', cur === ''));
		items.forEach(([label, val]) => group.appendChild(createChip(label, val, cur === val)));
	};
	const syncChips = (group, cur, fallback = '') =>
		group.querySelectorAll('button.mf-fw-chip').forEach(b => setActiveBtn(b, cur === (b.getAttribute('data-value') || fallback)));
	const bindChipGroup = (group, onPick) => group.addEventListener('click', ev => {
		const chip = ev.target?.closest?.('button.mf-fw-chip');
		if (chip) onPick(chip.getAttribute('data-value') || '');
	});

	function countSorted(items, extract) {
		const counts = Object.create(null);
		items.forEach(item => { const k = extract(item); if (k) counts[k] = (counts[k] || 0) + 1; });
		return Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1));
	}

	function subscribe(root, apply, isBusy) {
		let pending = false;
		subscriptions.push({ root, schedule: records => {
			if (pending || isBusy?.() || !records.some(record => {
				if (record.type !== 'childList' && record.type !== 'characterData') return false;
				let node = record.target, inCard = node === root;
				while (node && node !== root) {
					const cl = node.classList;
					if (cl?.contains('mf-fw-controls')) return false;
					if (cl && (cl.contains('mf-routes-card') || cl.contains('mf-proc-card') || cl.contains('table'))) inCard = true;
					node = node.parentNode;
				}
				const addsSection = Array.from(record.addedNodes || []).some(added =>
					added.nodeType === 1 && (/^(H3|TABLE)$/.test(added.tagName) || added.querySelector?.('h3, table, .table')));
				return node === root && (inCard || addsSection);
			})) return;
			pending = true;
			requestAnimationFrame(() => { pending = false; apply(); });
		} });
	}

	const getDataRows = tbl => tbl ? Array.from(tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr'))
		.filter(r => !r.classList.contains('table-titles')
			&& !r.classList.contains('cbi-section-table-titles')
			&& !r.classList.contains('placeholder')) : [];

	function buildControlShell({ placeholder, ariaLabel, toggleLabel, onQuery, onReset, groups, extra = [] }) {
		const searchInput = el('input', {
			type: 'search', className: 'mf-fw-search', placeholder,
			'aria-label': ariaLabel, autocomplete: 'off', spellcheck: 'false',
			on: { input: () => onQuery(norm(searchInput.value).toLowerCase()) }
		});
		const clearBtn = el('button', {
			type: 'button', className: 'mf-fw-search-clear', 'aria-label': '清除搜索',
			title: '清除搜索', hidden: true,
			on: { click: () => { searchInput.value = ''; onQuery(''); searchInput.focus?.(); } }
		}, '×');
		const countBadge = el('span', 'mf-pill mf-fw-count', '0 条');
		const toggleAllBtn = toggleLabel
			? el('button', { type: 'button', className: 'mf-fw-action-btn mf-fw-toggle-all', 'aria-pressed': 'false' }, toggleLabel)
			: null;
		const resetBtn = el('button', { type: 'button', className: 'mf-fw-reset-btn', hidden: true, on: { click: onReset } }, '重置过滤');
		/* Span avoids the mobile native-toolbar div:has(> button) reset. */
		const controls = el('div', 'mf-fw-controls', [
			el('div', 'mf-fw-controls-top', [
				el('span', 'mf-fw-search-wrap', [
					el('span', { className: 'mf-fw-search-icon', 'aria-hidden': 'true' }, svgIcon(ICONS.search)),
					searchInput, clearBtn
				]),
				el('div', 'mf-fw-controls-actions', [countBadge, toggleAllBtn])
			]),
			el('div', 'mf-fw-controls-filters', [
				...groups, el('div', 'mf-fw-chip-group mf-fw-chip-extra', [...extra, resetBtn])
			])
		]);
		return { controls, searchInput, clearBtn, countBadge, toggleAllBtn, resetBtn };
	}

	function decorateCardHeader(h3, onToggle) {
		if (!h3 || h3.dataset?.mfCardHead === '1') return h3;
		h3.dataset = h3.dataset || {};
		h3.dataset.mfCardHead = '1';
		h3.classList.add('mf-fw-table-head');
		h3.setAttribute('role', 'button');
		h3.setAttribute('tabindex', '0');
		h3.setAttribute('aria-expanded', 'true');

		const titleText = norm(h3.textContent);
		h3.textContent = '';
		[
			el('span', { className: 'mf-fw-chevron', 'aria-hidden': 'true' }, svgIcon(ICONS.chevron)),
			el('span', 'mf-fw-table-title', titleText),
			el('span', 'mf-pill mf-fw-table-meta')
		].forEach(n => h3.appendChild(n));
		h3.addEventListener('click', onToggle);
		h3.addEventListener('keydown', ev => {
			if (!ev.repeat && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); onToggle(); }
		});
		return h3;
	}

	function updateCardMeta(h3, text, filtering) {
		const meta = h3?.querySelector('.mf-fw-table-meta');
		if (meta) { setText(meta, text); meta.classList.toggle('tone-info', filtering); }
	}

	function ensureEmptyBanner(parent, message, onReset) {
		return parent.querySelector(':scope > .mf-fw-empty-state') || parent.appendChild(
			el('div', { className: 'mf-fw-empty-state', hidden: true }, [
				el('span', null, message),
				el('button', { type: 'button', className: 'mf-fw-reset-btn', on: { click: onReset } }, '重置过滤')
			])
		);
	}

	/* Status → Routes (ARP / IPv4 Routes / IPv6 Neighbours / IPv6 Routes) */
	function mountRoutes(root) {
		if (!root || root.nodeType !== 1 || root._mfRoutesMounted) return;
		root._mfRoutesMounted = true;

		const state = {
			query: '', sectionFilter: '', ifaceFilter: '',
			manualCollapsed: Object.create(null), searchCollapsed: Object.create(null),
			lastSectionSig: '', lastIfaceSig: ''
		};
		let ui, sectionGroup, ifaceGroup;

		const hasActiveFilter = () => state.query.length > 0 || state.sectionFilter !== '' || state.ifaceFilter !== '';

		function shortSectionLabel(title, idx) {
			const t = norm(title), low = t.toLowerCase();
			if (low === 'arp') return 'ARP';
			if (/ipv6/.test(low) && /邻|neigh/i.test(t)) return 'IPv6 邻居';
			if (/ipv6/.test(low) && /路由|route/i.test(t)) return 'IPv6 路由';
			if (/ipv4/.test(low) && /路由|route/i.test(t)) return 'IPv4 路由';
			return t || `分组 ${idx + 1}`;
		}

		function extractRowIface(row) {
			const badge = row.querySelector('.ifacebadge, .mf-pill');
			if (badge) return norm(badge.textContent);
			const cells = row.children || [];
			if (cells.length >= 3) {
				const first = norm(cells[0].textContent), last = norm(cells[cells.length - 1].textContent);
				if (first && !/[.:]/.test(first)) return first;
				if (last && !/[.:]/.test(last)) return last;
			}
			return '';
		}

		function wrapSections() {
			let seq = 0;
			root.querySelectorAll('h3').forEach(h3 => {
				if (h3.closest?.('.mf-status-card')) return;
				const next = h3.nextElementSibling;
				if (!next?.classList?.contains('table') || !h3.parentNode) return;
				const rawTitle = norm(h3.textContent), idx = seq++;
				const card = el('div', {
					className: 'mf-status-card mf-routes-card',
					'data-mf-section': `sec-${idx}`,
					'data-mf-section-label': shortSectionLabel(rawTitle, idx),
					'data-mf-section-title': rawTitle
				});
				h3.parentNode.insertBefore(card, h3);
				card.appendChild(h3);
				card.appendChild(next);
			});
		}

		function resetAll() {
			state.query = state.sectionFilter = state.ifaceFilter = '';
			state.searchCollapsed = Object.create(null);
			if (ui?.searchInput) ui.searchInput.value = '';
			applyAll();
		}

		function ensureControls() {
			if (ui?.controls.parentNode) return;
			const firstCard = root.querySelector('.mf-routes-card');
			if (!firstCard?.parentNode) return;

			sectionGroup = segGroup('section');
			ifaceGroup = segGroup('iface');
			ui = buildControlShell({
				placeholder: '搜索 IP、MAC、网关、接口、路由表、协议...', ariaLabel: '搜索路由与邻居表',
				toggleLabel: '全部收起', groups: [sectionGroup, ifaceGroup], onReset: resetAll,
				onQuery: q => { state.query = q; state.searchCollapsed = Object.create(null); applyAll(); }
			});
			firstCard.parentNode.insertBefore(ui.controls, firstCard);

			bindChipGroup(sectionGroup, val => {
				state.sectionFilter = state.sectionFilter === val ? '' : val;
				state.searchCollapsed = Object.create(null);
				applyAll();
			});
			bindChipGroup(ifaceGroup, val => {
				state.ifaceFilter = state.ifaceFilter === val ? '' : val;
				state.searchCollapsed = Object.create(null);
				applyAll();
			});
			ui.toggleAllBtn.addEventListener('click', () => {
				const cards = Array.from(root.querySelectorAll('.mf-routes-card'))
					.filter(c => c.getAttribute('data-mf-status-hidden') !== '1');
				if (!cards.length) return;
				const map = hasActiveFilter() ? state.searchCollapsed : state.manualCollapsed;
				const next = !cards.every(c => c.getAttribute('data-mf-collapsed') === '1');
				cards.forEach(c => { map[c.getAttribute('data-mf-section') || ''] = next; });
				applyAll(true);
			});
		}

		function syncDynamicChips(cards) {
			if (!sectionGroup || !ifaceGroup) return;
			const secList = cards.map(c => [c.getAttribute('data-mf-section-label') || '', c.getAttribute('data-mf-section') || '']);
			const secSig = secList.map(([l, k]) => `${k}:${l}`).join('|');
			if (secSig !== state.lastSectionSig) {
				state.lastSectionSig = secSig;
				fillChips(sectionGroup, '全部', secList, state.sectionFilter);
			}

			const allRows = cards.flatMap(c => getDataRows(c.querySelector('table.table, .table')));
			const ifaces = countSorted(allRows, extractRowIface).slice(0, 8);
			const ifaceSig = ifaces.join('|');
			if (ifaceSig !== state.lastIfaceSig) {
				state.lastIfaceSig = ifaceSig;
				fillChips(ifaceGroup, '全部接口', ifaces.map(i => [i, i.toLowerCase()]), state.ifaceFilter, true);
			}
		}

		function applyAll(animate) {
			wrapSections();
			ensureControls();
			const cards = Array.from(root.querySelectorAll('.mf-routes-card'));
			if (!cards.length) return;

			syncDynamicChips(cards);
			if (ui) {
				ui.clearBtn.hidden = !state.query.length;
				ui.resetBtn.hidden = !hasActiveFilter();
				syncChips(sectionGroup, state.sectionFilter);
				syncChips(ifaceGroup, state.ifaceFilter);
			}

			const filtering = hasActiveFilter();
			const tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];
			let totalRows = 0, matchedRows = 0, visibleCards = 0, allVisibleCollapsed = true;

			cards.forEach(card => {
				const key = card.getAttribute('data-mf-section') || '';
				const label = card.getAttribute('data-mf-section-label') || '';
				const title = card.getAttribute('data-mf-section-title') || label;
				const h3 = decorateCardHeader(card.querySelector(':scope > h3'), () => {
					const map = hasActiveFilter() ? state.searchCollapsed : state.manualCollapsed;
					map[key] = card.getAttribute('data-mf-collapsed') !== '1';
					applyAll(true);
				});

				const secAllowed = !state.sectionFilter || state.sectionFilter === key;
				const rows = getDataRows(card.querySelector('table.table, .table'));
				let cardMatched = 0;
				const prefix = `${label} ${title}`.toLowerCase();

				rows.forEach(row => {
					totalRows++;
					const ok = secAllowed
						&& (!state.ifaceFilter || extractRowIface(row).toLowerCase() === state.ifaceFilter)
						&& (!tokens.length || matchesTokens(`${prefix} ${norm(row.textContent).toLowerCase()}`, tokens));
					setAttrFlag(row, 'data-mf-row-hidden', !ok);
					if (ok) { cardMatched++; matchedRows++; }
				});

				const cardVisible = !filtering || (secAllowed && (cardMatched > 0 || (!rows.length && !state.ifaceFilter && !tokens.length)));
				setAttrFlag(card, 'data-mf-status-hidden', !cardVisible);

				const collapsed = filtering ? !!state.searchCollapsed[key] : !!state.manualCollapsed[key];
				setCollapsed(card, h3, collapsed, animate === true);
				updateCardMeta(h3, filtering ? `命中 ${cardMatched} / ${rows.length} 条` : `${rows.length} 条记录`, filtering);

				if (cardVisible) { visibleCards++; if (!collapsed) allVisibleCollapsed = false; }
			});

			if (ui) {
				setText(ui.countBadge, filtering ? `命中 ${matchedRows} / ${totalRows} 条` : `${cards.length} 分组 · ${totalRows} 条记录`);
				ui.countBadge.classList.toggle('tone-info', filtering);
				const allCol = visibleCards > 0 && allVisibleCollapsed;
				setText(ui.toggleAllBtn, allCol ? '全部展开' : '全部收起');
				setAttr(ui.toggleAllBtn, 'aria-pressed', String(allCol));
			}
			ensureEmptyBanner(cards[0].parentNode || root, '未找到匹配的路由或邻居记录', resetAll).hidden = !(filtering && visibleCards === 0);
		}

		applyAll();
		subscribe(root, applyAll);
	}

	/* Status → System Processes (Search / Owner Filter / Sort / Hide Kernel Threads) */
	function mountProcesses(root) {
		if (!root || root.nodeType !== 1 || root._mfProcsMounted) return;
		root._mfProcsMounted = true;

		const state = {
			query: '', ownerFilter: '', sortBy: 'pid', hideKernel: false,
			manualCollapsed: false, searchCollapsed: false, lastOwnerSig: ''
		};
		let ui, ownerGroup, sortGroup, kernelChip, isReordering = false;

		const isFiltering = () => state.query.length > 0 || state.ownerFilter !== '' || state.hideKernel;
		const cellText = (row, idx) => norm(row?.children?.[idx]?.textContent || '');
		const parsePercent = str => { const m = str.match(/-?[0-9]+(?:\.[0-9]+)?/); return m ? parseFloat(m[0]) : 0; };
		const parsePid = row => parseInt(cellText(row, 0), 10) || 0;
		const getCpu = row => parsePercent(cellText(row, 3));
		const getMem = row => parsePercent(cellText(row, 4));

		function ensureProcessCard() {
			const existing = root.querySelector('.mf-proc-card');
			if (existing) return existing;
			const tbl = root.querySelector('table.table, .table');
			if (!tbl?.parentNode) return null;
			const card = el('div', 'mf-status-card mf-proc-card', el('h3', null, '运行中进程'));
			tbl.parentNode.insertBefore(card, tbl);
			card.appendChild(tbl);
			return card;
		}

		function resetAll() {
			state.query = state.ownerFilter = '';
			state.sortBy = 'pid';
			state.hideKernel = state.searchCollapsed = false;
			if (ui?.searchInput) ui.searchInput.value = '';
			applyAll();
		}

		function ensureControls(card) {
			if (ui?.controls.parentNode || !card?.parentNode) return;
			ownerGroup = segGroup('owner');
			sortGroup = segGroup('sort', [['pid', 'PID 排序'], ['cpu', 'CPU 降序'], ['mem', '内存降序']]
				.map(([v, label]) => createChip(label, v, v === 'pid')));
			kernelChip = createChip('隐藏内核线程', 'kernel', false, 'mf-fw-traffic-chip');
			kernelChip.addEventListener('click', () => { state.hideKernel = !state.hideKernel; state.searchCollapsed = false; applyAll(); });

			ui = buildControlShell({
				placeholder: '搜索 PID、所有者、命令关键字...', ariaLabel: '搜索系统进程',
				groups: [ownerGroup, sortGroup], extra: [kernelChip], onReset: resetAll,
				onQuery: q => { state.query = q; state.searchCollapsed = false; applyAll(); }
			});
			card.parentNode.insertBefore(ui.controls, card);

			bindChipGroup(ownerGroup, val => {
				state.ownerFilter = state.ownerFilter === val ? '' : val;
				state.searchCollapsed = false;
				applyAll();
			});
			bindChipGroup(sortGroup, val => { state.sortBy = val || 'pid'; applyAll(); });
		}

		function syncOwnerChips(rows) {
			if (!ownerGroup) return;
			const owners = countSorted(rows, r => cellText(r, 1));
			const top = owners.slice(0, 5), hasOther = owners.length > 5;
			const sig = top.join('|') + (hasOther ? '|__other' : '');
			if (sig === state.lastOwnerSig) return;
			state.lastOwnerSig = sig;

			const items = top.map(o => [o, o.toLowerCase()]);
			if (hasOther) items.push(['其他', '__other']);
			fillChips(ownerGroup, '全部用户', items, state.ownerFilter, true);
			ownerGroup._mfTopOwners = top.map(o => o.toLowerCase());
		}

		function sortRows(rows) {
			if (rows.length < 2 || !rows[0].parentNode) return;
			const parent = rows[0].parentNode;
			const sorted = rows.slice().sort((a, b) =>
				(state.sortBy === 'cpu' ? getCpu(b) - getCpu(a) : state.sortBy === 'mem' ? getMem(b) - getMem(a) : 0)
				|| parsePid(a) - parsePid(b));
			if (!sorted.some((r, i) => r !== rows[i])) return;
			isReordering = true;
			try { sorted.forEach(r => parent.appendChild(r)); }
			finally { isReordering = false; }
		}

		function applyAll(animate) {
			const card = ensureProcessCard();
			if (!card) return;
			ensureControls(card);

			const h3 = decorateCardHeader(card.querySelector(':scope > h3'), () => {
				const next = card.getAttribute('data-mf-collapsed') !== '1';
				if (isFiltering()) state.searchCollapsed = next;
				else state.manualCollapsed = next;
				applyAll(true);
			});
			const rows = getDataRows(card.querySelector('table.table, .table'));

			syncOwnerChips(rows);
			if (ui) {
				ui.clearBtn.hidden = !state.query.length;
				ui.resetBtn.hidden = !(isFiltering() || state.sortBy !== 'pid');
				setActiveBtn(kernelChip, state.hideKernel);
				syncChips(ownerGroup, state.ownerFilter);
				syncChips(sortGroup, state.sortBy, 'pid');
			}
			sortRows(rows);

			const filtering = isFiltering();
			const tokens = state.query ? state.query.split(/\s+/).filter(Boolean) : [];
			const topOwners = ownerGroup?._mfTopOwners || [];
			let matched = 0, sumCpu = 0, sumMem = 0;

			rows.forEach(row => {
				const owner = cellText(row, 1).toLowerCase(), cmd = cellText(row, 2);
				sumCpu += getCpu(row);
				sumMem += getMem(row);

				const ok = !(state.hideKernel && /^\[.+\]$/.test(cmd))
					&& (!state.ownerFilter || (state.ownerFilter === '__other' ? !topOwners.includes(owner) : owner === state.ownerFilter))
					&& (!tokens.length || matchesTokens(`${parsePid(row)} ${owner} ${cmd}`.toLowerCase(), tokens));
				setAttrFlag(row, 'data-mf-row-hidden', !ok);
				if (ok) matched++;
			});

			setCollapsed(card, h3, filtering ? state.searchCollapsed : state.manualCollapsed, animate === true);
			updateCardMeta(h3, filtering
				? `命中 ${matched} / ${rows.length} 进程`
				: `${rows.length} 进程 · CPU ${Math.round(sumCpu)}% · 内存 ${Math.round(sumMem)}%`, filtering);

			if (ui) {
				setText(ui.countBadge, filtering ? `命中 ${matched} / ${rows.length} 进程` : `${rows.length} 进程`);
				ui.countBadge.classList.toggle('tone-info', filtering);
			}
			const empty = filtering && matched === 0 && rows.length > 0;
			setAttrFlag(card, 'data-mf-status-hidden', empty);
			ensureEmptyBanner(card.parentNode || root, '未找到匹配的系统进程', resetAll).hidden = !empty;
		}

		applyAll();
		subscribe(root, applyAll, () => isReordering);
	}

	observeLuciContainers(target => {
		if (subscriptions.some(sub => {
			for (let node = target; node; node = node.parentNode) if (node === sub.root) return true;
			return false;
		})) return;
		if (page === 'admin-status-routes') mountRoutes(target);
		else if (page === 'admin-status-processes') mountProcesses(target);
	}, records => {
		subscriptions = subscriptions.filter(sub => sub.root.isConnected !== false);
		subscriptions.forEach(sub => sub.schedule(records));
	});
}

if (typeof window !== 'undefined' && typeof window.__mfThemeRuntime?.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('routes-processes', mountThemeRoutesAndProcesses);
