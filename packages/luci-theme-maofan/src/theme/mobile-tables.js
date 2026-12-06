function mountThemeMobileTables(observeLuciContainers) {
	/* Mobile Card-Table Annotator for Native LuCI Tables (div.table, table > tbody > tr, table > tr) */
	const INTERACTIVE_SEL = 'input, select, textarea, button, .btn, .cbi-button, img, svg, .mf-luci-ico, .ifacebadge, .zonebadge, .cbi-progressbar, .cbi-dropdown, .mf-select, a';
	const BUTTON_SEL = 'button, .btn, .cbi-button, input[type="button"], input[type="submit"], input[type="reset"]';
	const COMPLEX_SEL = '.ifacebox, .zone-forwards, .cbi-progressbar, input[type="text"], input[type="password"], input[type="number"], input[type="search"], select, .mf-select, .cbi-dropdown:not(.btn):not(.cbi-button), .cbi-dynlist, textarea';
	const NON_BTN_INPUT_SEL = 'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="hidden"]), select, textarea, .mf-select, .cbi-dropdown:not(.btn):not(.cbi-button)';
	const FLOW_SKIP_SEL = '.ifacebadge, .ifacebox, .zonebadge, .cbi-progressbar, .cbi-dropdown, .mf-select, .cbi-tooltip, pre, textarea, table, ul, ol';
	const FLOW_BLOCK_SEL = `pre, textarea, table, ul, ol, ${COMPLEX_SEL}, ${BUTTON_SEL}`;
	const ITEMLIST_SEL = '.network-status-table .ifacebox-body > span, .network-status-table .ifacebadge.large > span, '
		+ ['#cbi-network-interface .td[data-name="_ifacestat"]', '#cbi-network-interface .td[data-name="_stat"]',
			'#cbi-wireless-wifi-device .td[data-name="_stat"]'].map(p => `${p}, ${p} > span, ${p} > div`).join(', ');

	const visualLen = str => {
		const s = normalizeText(str);
		let len = 0;
		for (let i = 0; i < s.length; i++) len += s.charCodeAt(i) > 255 ? 2 : 1;
		return len;
	};
	const meaningfulChildren = el => [...(el.childNodes || [])].filter(n => n.nodeType === 1 || (n.nodeType === 3 && normalizeText(n.textContent).length > 0));
	const hasVisibleBr = cell => [...cell.querySelectorAll('br')].some(br => !br.closest?.('.ifacebadge'));

	function isHeaderRow(row) {
		if (!row?.children?.length) return false;
		if (row.classList.contains('table-titles') || row.classList.contains('cbi-section-table-titles')) return true;
		let hasTh = false;
		for (const c of row.children) {
			if (c.tagName === 'TH' || c.classList?.contains('th')) hasTh = true;
			else if (c.tagName === 'TD' || c.classList?.contains('td')) return false;
		}
		return hasTh;
	}

	function promoteOrphanHalfCells(items, isDense) {
		if (isDense) {
			const halves = items.filter(it => it.span === 'half');
			if (halves.length % 2 === 1) halves[halves.length - 1].span = 'full';
			return;
		}
		let run = [];
		const flush = () => { if (run.length % 2 === 1) run[run.length - 1].span = 'full'; run = []; };
		items.forEach(it => it.span === 'half' ? run.push(it) : flush());
		flush();
	}

	function assignButtonTileRuns(items, hideTitles) {
		const spanMap = { 1: 'full', 2: 'half', 3: 'third', 4: 'quarter' };
		let run = [];
		const flush = () => {
			const len = run.length;
			if (!len) return;
			const span = spanMap[len] || 'half', tile = len === 1 ? 'single' : '1';
			run.forEach((it, k) => {
				it.span = (len >= 5 && len % 2 === 1 && k === len - 1) ? 'full' : span;
				it.btnTile = tile;
				if (hideTitles || (it.hdr && it.btnLabel && it.hdr.toLowerCase() === it.btnLabel.toLowerCase())) it.hideTitle = true;
			});
			run = [];
		};
		items.forEach(it => it.kind === 'btn' ? run.push(it) : flush());
		flush();
	}

	function getBrGroups(container) {
		const groups = [];
		let cur = [];
		const push = () => {
			if (cur.some(n => n.nodeType === 1 || (n.nodeType === 3 && normalizeText(n.textContent).length > 0))) groups.push(cur);
			cur = [];
		};
		for (const n of (container.childNodes || [])) {
			if (n.nodeType === 1 && n.tagName === 'BR') push(); else cur.push(n);
		}
		push();
		return groups;
	}

	function groupBrNodes(container, wrapInChild, flowClass, isRatePair) {
		const groups = getBrGroups(container);
		if (!groups.length) return false;
		const flow = wrapInChild ? mfEl('span') : container;
		flow.setAttribute('data-mf-rule-flow', '1');
		if (flow.classList) {
			flow.classList.add('mf-rule-flow');
			if (flowClass) flow.classList.add(flowClass);
			if (isRatePair && groups.length === 2) flow.classList.add('mf-rate-pair');
			else flow.classList.remove('mf-rate-pair');
		}
		while (container.firstChild) container.removeChild(container.firstChild);
		groups.forEach(g => flow.appendChild(mfEl('span', 'mf-rule-part', null, null, g)));
		if (wrapInChild) container.appendChild(flow);
		return true;
	}

	function groupInterfaceStatus(container) {
		const labels = { connection: ['Protocol', 'Uptime', 'MAC'], traffic: ['RX', 'TX'], address: ['IPv4', 'IPv6', 'IPv6-PD'] };
		const headings = { connection: '连接', traffic: '流量', address: '地址' };
		const sections = { connection: [], traffic: [], address: [], notes: [] };
		const types = Object.keys(labels), labelTypes = new Map();
		for (const type of types) {
			for (const lbl of labels[type]) {
				labelTypes.set(lbl, type);
				if (typeof window._ === 'function') labelTypes.set(window._(lbl), type);
			}
		}
		for (const nodes of getBrGroups(container)) {
			const first = nodes.find(n => n.nodeType === 1);
			const label = first?.tagName === 'STRONG' ? first
				: (first?.tagName === 'SPAN' && !first.querySelector(':scope > br') ? first.querySelector(':scope > strong') : null);
			const type = label && labelTypes.get(normalizeText(label.textContent).replace(/\s*[:：]$/, ''));
			sections[type || 'notes'].push(nodes);
		}
		if (!types.some(t => sections[t].length)) return;
		const layout = mfEl('span', 'mf-interface-status');
		for (const type of [...types, 'notes']) {
			if (!sections[type].length) continue;
			const sec = mfEl('span', 'mf-interface-status-group', null, { 'data-group': type });
			if (headings[type]) sec.appendChild(mfEl('span', 'mf-interface-status-label', headings[type]));
			sections[type].forEach(nodes => sec.appendChild(mfEl('span', 'mf-interface-status-row', null, null, nodes)));
			layout.appendChild(sec);
		}
		container.textContent = '';
		container.appendChild(layout);
	}

	function enhanceCellBrFlow(cell, isCombinedRate) {
		if (!cell || cell.classList.contains('cbi-section-actions') || cell.querySelector(FLOW_BLOCK_SEL)) return;
		if (cell.querySelector(':scope > br')) { groupBrNodes(cell, true, '', isCombinedRate); return; }
		let cur = cell;
		for (let depth = 0; depth < 2; depth++) {
			const kids = meaningfulChildren(cur);
			const child = kids.length === 1 && kids[0].nodeType === 1 ? kids[0] : null;
			if (!child || !['SMALL', 'SPAN', 'DIV'].includes(child.tagName) || child.matches?.(FLOW_SKIP_SEL)) break;
			if (child.querySelector(':scope > br')) { groupBrNodes(child, false, '', isCombinedRate); return; }
			cur = child;
		}
	}

	function enhanceStatusItemLists(container) {
		if (!container?.querySelectorAll) return;
		const targets = [...container.querySelectorAll(ITEMLIST_SEL)];
		if (container.matches?.(ITEMLIST_SEL)) targets.unshift(container);
		for (const el of targets) {
			if (el.closest?.('.cbi-tooltip') || el.querySelector(FLOW_BLOCK_SEL)) continue;
			if (el.closest('[data-name="_ifacestat"]')) { groupInterfaceStatus(el); continue; }
			if (!el.querySelector(':scope > br')) continue;
			groupBrNodes(el, el.tagName === 'TD' || !!el.classList?.contains('td'), 'mf-itemlist-flow', false);
		}
	}

	function annotateLuciTable(tbl) {
		if (!tbl || tbl.nodeType !== 1 || tbl.classList.contains('mf-table') || tbl.closest?.('.mf-dashboard')) return;
		if (tbl.classList.contains('mf-rt-stats')) { setAttrIfChanged(tbl, 'data-mf-table', 'rt-stats'); return; }

		const isHtml = tbl.tagName === 'TABLE';
		const allRows = [...tbl.querySelectorAll(isHtml ? ':scope > thead > tr, :scope > tbody > tr, :scope > tr' : ':scope > .tr')];
		let titleRow = isHtml
			? (tbl.querySelector(':scope > thead > tr')
				|| tbl.querySelector(':scope > tbody > tr.table-titles, :scope > tbody > tr.cbi-section-table-titles, :scope > tr.table-titles, :scope > tr.cbi-section-table-titles'))
			: tbl.querySelector(':scope > .tr.table-titles, :scope > .tr.cbi-section-table-titles');
		if (!titleRow && allRows.length && isHeaderRow(allRows[0])) titleRow = allRows[0];

		const dataRows = allRows.filter(r => r !== titleRow && r.parentNode?.tagName !== 'THEAD'
			&& !r.classList.contains('table-titles') && !r.classList.contains('cbi-section-table-titles')
			&& !r.classList.contains('cbi-section-table-descr'));

		if (titleRow) {
			const headers = [...titleRow.children].map(c => normalizeText(c.textContent));
			if (headers.length >= 2) {
				setAttrIfChanged(tbl, 'data-mf-table', 'cards');
				setAttrIfChanged(titleRow, 'data-mf-table-head', '1');
				const page = document.body?.getAttribute('data-page') || '';
				const isLeases6 = tbl.id === 'lease6_status_table' || tbl.id === 'leases6_status_table' || tbl.classList.contains('leases6');
				const isLeases = isLeases6 || tbl.id === 'lease_status_table' || tbl.classList.contains('leases');
				const isAssoc = tbl.classList.contains('assoclist') || tbl.id === 'wifi_assoclist_table';
				const isPackages = tbl.id === 'packages', isStartup = page === 'admin-system-startup';
				const hideBtnTitles = isStartup || page === 'admin-status-processes' || page === 'admin-system-fstab';

				for (const row of dataRows) {
					if (row.classList.contains('placeholder')) continue;
					const cells = [...row.children];
					if (cells.length === 1) {
						removeAttrIfPresent(cells[0], 'data-mf-empty');
						removeAttrIfPresent(cells[0], 'data-mf-inline-kv');
						setAttrIfChanged(cells[0], 'data-mf-span', 'full');
						continue;
					}
					const visibleItems = [];
					const startupPair = isStartup && cells.length >= 2 && !cells[0].querySelector(BUTTON_SEL) && !cells[1].querySelector(BUTTON_SEL);

					cells.forEach((cell, idx) => {
						const hdr = headers[idx] || '';
						if (hdr && !cell.getAttribute('data-title')) cell.setAttribute('data-title', hdr);
						const txt = normalizeText(cell.textContent);
						if (!txt && !cell.querySelector(INTERACTIVE_SEL)) {
							setAttrIfChanged(cell, 'data-mf-empty', '1');
							['data-mf-span', 'data-mf-action-cell', 'data-mf-btn-tile', 'data-mf-hide-title', 'data-mf-inline-kv']
								.forEach(a => removeAttrIfPresent(cell, a));
							return;
						}
						removeAttrIfPresent(cell, 'data-mf-empty');

						const buttons = cell.querySelectorAll(BUTTON_SEL), btnCount = buttons.length;
						const isSecAct = cell.classList.contains('cbi-section-actions');
						const hasAction = isSecAct || cell.getAttribute('data-widget') === 'button' || btnCount > 0;
						const btnLabel = btnCount === 1 ? normalizeText(buttons[0].textContent || buttons[0].value || buttons[0].getAttribute('title') || '') : '';
						const isSingleBtn = !isSecAct && btnCount === 1 && !cell.querySelector(NON_BTN_INPUT_SEL)
							&& (!txt || (btnLabel && txt.length <= btnLabel.length + 2));

						const hasComplex = !!cell.querySelector(COMPLEX_SEL);
						const preBreak = hasVisibleBr(cell) || !!cell.querySelector('.mf-rule-flow') || !!cell.classList?.contains('mf-rule-flow');
						const isCombinedRate = isAssoc && (idx === 4 || idx === 5) && (preBreak || txt.length > 24 || /\//.test(hdr));
						enhanceCellBrFlow(cell, isCombinedRate);
						const hasBreak = hasVisibleBr(cell) || !!cell.querySelector('.mf-rule-flow') || !!cell.classList?.contains('mf-rule-flow');

						const item = {
							cell, hdr, txt, btnLabel, kind: 'data', span: 'half', actionCell: '', btnTile: '', hideTitle: false,
							hasAction, hasComplex, hasBreak,
							hasBadge: !!cell.querySelector('.ifacebadge, .zonebadge, .mf-pill'),
							isCheckOnly: !!cell.querySelector('input[type="checkbox"], input[type="radio"]') && !hasComplex && visualLen(txt) <= 12
						};
						if (isSecAct) { item.kind = 'actions'; item.span = 'full'; }
						else if (btnCount >= 2) { item.kind = 'actions'; item.span = 'full'; item.actionCell = 'multi'; }
						else if (isSingleBtn) { item.kind = 'btn'; item.span = 'full'; }
						else if (startupPair && idx < 2) item.span = idx === 0 ? 'narrow' : 'wide';
						else if (hasAction || hasComplex || txt.length > 24 || hasBreak || (isLeases && idx === 0)
							|| (isLeases6 && (idx === 1 || idx === 2)) || (isAssoc && (idx === 0 || idx === 2))
							|| isCombinedRate || (isPackages && (idx === 0 || idx === 3))) item.span = 'full';
						visibleItems.push(item);
					});

					assignButtonTileRuns(visibleItems, hideBtnTitles);
					promoteOrphanHalfCells(visibleItems, isAssoc);

					for (const it of visibleItems) {
						syncAttr(it.cell, 'data-mf-span', it.span === 'half' ? '' : it.span);
						syncAttr(it.cell, 'data-mf-action-cell', it.actionCell);
						syncAttr(it.cell, 'data-mf-btn-tile', it.btnTile);
						syncAttr(it.cell, 'data-mf-hide-title', it.hideTitle ? '1' : '');
						const title = it.cell.getAttribute('data-title') || '';
						const kids = meaningfulChildren(it.cell);
						const singleVal = kids.length === 1 || (kids.length === 0 && it.txt.length > 0);
						const tLen = visualLen(title), vLen = visualLen(it.txt);
						const canInline = it.span === 'full' && it.kind === 'data' && title.length > 0
							&& !it.hideTitle && !it.hasAction && !it.hasComplex && !it.hasBreak && singleVal
							&& (it.isCheckOnly || (it.hasBadge && tLen <= 16 && vLen <= 38)
								|| (it.txt.length > 0 && tLen <= 16 && vLen <= 24 && (tLen + vLen) <= 36));
						syncAttr(it.cell, 'data-mf-inline-kv', canInline ? '1' : '');
					}
				}
				return;
			}
		}

		// Headerless 2-column key-value table (System / Memory / Storage on Status Overview)
		if (dataRows.length && dataRows.every(r => r.classList.contains('placeholder') || r.children.length === 2)) {
			setAttrIfChanged(tbl, 'data-mf-table', 'kv');
			for (const r of dataRows) {
				if (r.classList.contains('placeholder') || r.children.length !== 2) { removeAttrIfPresent(r, 'data-mf-kv-inline'); continue; }
				const kLen = visualLen(r.children[0].textContent), vCell = r.children[1], vTxt = normalizeText(vCell.textContent), vLen = visualLen(vTxt);
				const canInline = vTxt.length > 0 && !vCell.querySelector(COMPLEX_SEL) && !vCell.querySelector(BUTTON_SEL)
					&& !hasVisibleBr(vCell) && kLen <= 16 && vLen <= 28 && (kLen + vLen) <= 38;
				syncAttr(r, 'data-mf-kv-inline', canInline ? '1' : '');
			}
		}
	}

	observeLuciContainers(c => {
		if (!c || c.nodeType !== 1) return;
		const table = c.closest?.('.table, table.table');
		if (table) annotateLuciTable(table);
		c.querySelectorAll('.table, table.table').forEach(annotateLuciTable);
		enhanceStatusItemLists(c.closest?.('.ifacebox-body, .ifacebadge.large, .td[data-name="_stat"], .td[data-name="_ifacestat"]') || c);
	});
}
