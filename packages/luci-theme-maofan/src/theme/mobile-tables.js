function mountThemeMobileTables(observeLuciContainers) {
	/* ============================================================================
	 * Mobile Card-Table Annotator for Native LuCI Tables (Zero Horizontal Scroll)
	 * Auto-hydrates data-title, data-mf-table="cards|kv", data-mf-span, and
	 * action-cell metadata while preventing orphan half-row blanks & overflows.
	 * Supports div.table, HTML table > tbody > tr, and JS E('table') direct table > tr.
	 * ============================================================================ */
	var INTERACTIVE_OR_MEDIA_SELECTOR = 'input, select, textarea, button, .btn, .cbi-button, img, svg, .mf-luci-ico, .ifacebadge, .zonebadge, .cbi-progressbar, .cbi-dropdown, .mf-select, a';
	var BUTTON_SELECTOR = 'button, .btn, .cbi-button, input[type="button"], input[type="submit"], input[type="reset"]';
	var COMPLEX_WIDGET_SELECTOR = '.ifacebox, .zone-forwards, .cbi-progressbar, input[type="text"], input[type="password"], input[type="number"], input[type="search"], select, .mf-select, .cbi-dropdown:not(.btn):not(.cbi-button), .cbi-dynlist, textarea';
	var NON_BUTTON_INPUT_SELECTOR = 'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="hidden"]), select, textarea, .mf-select, .cbi-dropdown:not(.btn):not(.cbi-button)';
	var FLOW_SKIP_CONTAINER_SELECTOR = '.ifacebadge, .ifacebox, .zonebadge, .cbi-progressbar, .cbi-dropdown, .mf-select, .cbi-tooltip, pre, textarea, table, ul, ol';
	var FLOW_BLOCK_DESCENDANT_SELECTOR = 'pre, textarea, table, ul, ol, ' + COMPLEX_WIDGET_SELECTOR + ', ' + BUTTON_SELECTOR;

	function visualLen(str) {
		var s = normalizeText(str);
		var len = 0;
		for (var i = 0; i < s.length; i++)
			len += s.charCodeAt(i) > 255 ? 2 : 1;
		return len;
	}

	function getMeaningfulChildNodes(el) {
		var out = [];
		var nodes = el.childNodes || [];
		for (var i = 0; i < nodes.length; i++) {
			var n = nodes[i];
			if (n.nodeType === 1)
				out.push(n);
			else if (n.nodeType === 3 && normalizeText(n.textContent).length > 0)
				out.push(n);
		}
		return out;
	}

	function hasSingleInlineValue(el, txt) {
		var meaningful = getMeaningfulChildNodes(el);
		if (meaningful.length === 1)
			return true;
		return meaningful.length === 0 && txt.length > 0;
	}

	function buttonText(btn) {
		if (!btn)
			return '';
		return normalizeText(btn.textContent || btn.value || btn.getAttribute('title') || '');
	}

	function hasVisibleLineBreak(cell) {
		var brs = cell.querySelectorAll('br');
		for (var i = 0; i < brs.length; i++) {
			if (!brs[i].closest || !brs[i].closest('.ifacebadge'))
				return true;
		}
		return false;
	}

	function isVisuallyEmptyCell(cell, txt) {
		if (txt)
			return false;
		return !cell.querySelector(INTERACTIVE_OR_MEDIA_SELECTOR);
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

	function promoteOrphanHalfCells(items, isDense) {
		if (isDense) {
			var halves = [];
			for (var i = 0; i < items.length; i++) {
				if (items[i].span === 'half')
					halves.push(items[i]);
			}
			if (halves.length % 2 === 1)
				halves[halves.length - 1].span = 'full';
			return;
		}

		var run = [];
		function flushRun() {
			if (run.length % 2 === 1)
				run[run.length - 1].span = 'full';
			run = [];
		}

		for (var j = 0; j < items.length; j++) {
			if (items[j].span === 'half')
				run.push(items[j]);
			else
				flushRun();
		}
		flushRun();
	}

	function assignButtonTileRuns(items, hideButtonTitles) {
		var run = [];
		function flushRun() {
			var len = run.length;
			if (!len)
				return;
			var span = 'full';
			var tileMode = 'single';
			if (len === 2) {
				span = 'half';
				tileMode = '1';
			} else if (len === 3) {
				span = 'third';
				tileMode = '1';
			} else if (len === 4) {
				span = 'quarter';
				tileMode = '1';
			} else if (len >= 5) {
				span = 'half';
				tileMode = '1';
			}
			for (var k = 0; k < len; k++) {
				var it = run[k];
				it.span = (len >= 5 && len % 2 === 1 && k === len - 1) ? 'full' : span;
				it.btnTile = tileMode;
				if (hideButtonTitles || (it.hdr && it.btnLabel && it.hdr.toLowerCase() === it.btnLabel.toLowerCase()))
					it.hideTitle = true;
			}
			run = [];
		}

		for (var i = 0; i < items.length; i++) {
			if (items[i].kind === 'btn')
				run.push(items[i]);
			else
				flushRun();
		}
		flushRun();
	}

	function getBrGroups(container) {
		var nodes = Array.from(container.childNodes || []);
		var groups = [];
		var cur = [];
		function pushGroup() {
			var hasContent = cur.some(function(n) {
				if (n.nodeType === 1)
					return true;
				return n.nodeType === 3 && normalizeText(n.textContent).length > 0;
			});
			if (hasContent)
				groups.push(cur);
			cur = [];
		}
		for (var i = 0; i < nodes.length; i++) {
			var n = nodes[i];
			if (n.nodeType === 1 && n.tagName === 'BR')
				pushGroup();
			else
				cur.push(n);
		}
		pushGroup();
		return groups;
	}

	function groupBrNodes(container, wrapInChild, flowClass, isRatePair) {
		var groups = getBrGroups(container);
		if (!groups.length)
			return false;

		var flow = wrapInChild ? document.createElement('span') : container;
		flow.setAttribute('data-mf-rule-flow', '1');
		if (flow.classList) {
			flow.classList.add('mf-rule-flow');
			if (flowClass)
				flow.classList.add(flowClass);
			if (isRatePair && groups.length === 2)
				flow.classList.add('mf-rate-pair');
			else
				flow.classList.remove('mf-rate-pair');
		}
		while (container.firstChild)
			container.removeChild(container.firstChild);
		groups.forEach(function(group) {
			var span = document.createElement('span');
			span.className = 'mf-rule-part';
			group.forEach(function(child) {
				span.appendChild(child);
			});
			flow.appendChild(span);
		});
		if (wrapInChild)
			container.appendChild(flow);
		return true;
	}

	function groupInterfaceStatus(container) {
		var groups = getBrGroups(container);
		var labels = {
			connection: ['Protocol', 'Uptime', 'MAC', '协议', '运行时间', '已连接时间', 'MAC 地址', 'MAC地址'],
			traffic: ['RX', 'TX', '接收', '发送'],
			address: ['IPv4', 'IPv6', 'IPv6-PD', 'IPv4 地址', 'IPv6 地址']
		};
		var headings = { connection: '连接', traffic: '流量', address: '地址' };
		var sections = { connection: [], traffic: [], address: [], notes: [] };
		var types = Object.keys(labels);
		var labelTypes = new Map();
		types.forEach(function(type) {
			labels[type].forEach(function(label) {
				labelTypes.set(label, type);
				if (typeof window._ === 'function')
					labelTypes.set(window._(label), type);
			});
		});
		groups.forEach(function(nodes) {
			var first = nodes.find(function(node) { return node.nodeType === 1; });
			var label = first && first.tagName === 'STRONG' ? first : null;
			if (first && first.tagName === 'SPAN' && !first.querySelector(':scope > br'))
				label = first.querySelector(':scope > strong');
			var name = label && normalizeText(label.textContent).replace(/\s*[:：]$/, '');
			var type = labelTypes.get(name);
			var direction = '';
			if (type === 'traffic')
				direction = (name === 'RX' || name === '接收' || (typeof window._ === 'function' && name === window._('RX'))) ? 'rx' : 'tx';
			sections[type || 'notes'].push({ nodes: nodes, direction: direction });
		});
		if (!types.some(function(type) { return sections[type].length; }))
			return;

		var layout = document.createElement('span');
		layout.className = 'mf-interface-status';
		types.concat('notes').forEach(function(type) {
			if (!sections[type].length)
				return;
			var section = document.createElement('span');
			section.className = 'mf-interface-status-group';
			section.setAttribute('data-group', type);
			if (headings[type]) {
				var heading = document.createElement('span');
				heading.className = 'mf-interface-status-label';
				heading.textContent = headings[type];
				section.appendChild(heading);
			}
			sections[type].forEach(function(part) {
				var row = document.createElement('span');
				row.className = 'mf-interface-status-row';
				if (part.direction)
					row.setAttribute('data-direction', part.direction);
				part.nodes.forEach(function(node) { row.appendChild(node); });
				section.appendChild(row);
			});
			layout.appendChild(section);
		});
		container.textContent = '';
		container.appendChild(layout);
	}

	/* LuCI itemlist() emits one .nowrap per value and alternates pipes and BRs.
	 * Keep the nodes (including pending-change links) so polling still owns them. */
	function formatRadioFields(cell) {
		var parts = cell.querySelectorAll('div > span.nowrap');
		var grouped = false;
		for (var i = 0; i < parts.length; i++) {
			var parent = parts[i].parentElement;
			if (parent === cell || parts[i].closest('.cbi-tooltip, .ifacebadge'))
				continue;
			grouped = true;
			if (parent.classList.contains('mf-radio-fields'))
				continue;
			parent.classList.add('mf-radio-fields');
			Array.from(parent.childNodes).forEach(function(child) {
				if (child.nodeType === 3 && normalizeText(child.textContent) === '|')
					parent.removeChild(child);
			});
		}
		return grouped;
	}

	function enhanceCellBrFlow(cell, isCombinedAssocRate) {
		if (!cell || cell.classList.contains('cbi-section-actions') || cell.getAttribute('data-name') === '_ifacestat')
			return;
		if (cell.querySelector(FLOW_BLOCK_DESCENDANT_SELECTOR))
			return;
		if (cell.getAttribute('data-name') === '_stat' && cell.closest('#cbi-wireless-wifi-device'))
			return;

		if (cell.querySelector(':scope > br')) {
			groupBrNodes(cell, true, '', isCombinedAssocRate);
			return;
		}

		var cur = cell;
		for (var depth = 0; depth < 2; depth++) {
			var meaningful = getMeaningfulChildNodes(cur);
			if (meaningful.length !== 1 || meaningful[0].nodeType !== 1)
				break;
			var child = meaningful[0];
			if (child.tagName !== 'SMALL' && child.tagName !== 'SPAN' && child.tagName !== 'DIV')
				break;
			if (child.matches && child.matches(FLOW_SKIP_CONTAINER_SELECTOR))
				break;
			if (child.querySelector(':scope > br')) {
				groupBrNodes(child, false, '', isCombinedAssocRate);
				return;
			}
			cur = child;
		}
	}

	function enhanceStatusItemLists(container) {
		if (!container || !container.querySelectorAll)
			return;
		var selector = '.network-status-table .ifacebox-body > span, '
			+ '.network-status-table .ifacebadge.large > span, '
			+ '#cbi-network-interface .td[data-name="_ifacestat"], '
			+ '#cbi-network-interface .td[data-name="_ifacestat"] > span, '
			+ '#cbi-network-interface .td[data-name="_ifacestat"] > div, '
			+ '#cbi-network-interface .td[data-name="_stat"], '
			+ '#cbi-network-interface .td[data-name="_stat"] > span, '
			+ '#cbi-network-interface .td[data-name="_stat"] > div, '
			+ '#cbi-wireless-wifi-device .td[data-name="_stat"], '
			+ '#cbi-wireless-wifi-device .td[data-name="_stat"] > span, '
			+ '#cbi-wireless-wifi-device .td[data-name="_stat"] > div';
		var targets = Array.from(container.querySelectorAll(selector));
		if (container.matches && container.matches(selector))
			targets.unshift(container);
		for (var i = 0; i < targets.length; i++) {
			var el = targets[i];
			if (el.closest && el.closest('.cbi-tooltip, .mf-radio-fields'))
				continue;
			if (el.querySelector(FLOW_BLOCK_DESCENDANT_SELECTOR))
				continue;
			if (el.getAttribute('data-name') === '_stat' && el.closest('#cbi-wireless-wifi-device') && formatRadioFields(el))
				continue;
			if (el.closest('[data-name="_ifacestat"]')) {
				if (!el.closest('.mf-interface-status') && !el.querySelector('.mf-interface-status'))
					groupInterfaceStatus(el);
				continue;
			}
			if (!el.querySelector(':scope > br'))
				continue;
			var isTd = el.tagName === 'TD' || (el.classList && el.classList.contains('td'));
			groupBrNodes(el, isTd, 'mf-itemlist-flow', false);
		}
	}

	function annotateLuciTable(tbl) {
		if (!tbl || tbl.nodeType !== 1)
			return;
		if (tbl.getAttribute('data-mf-paged') || tbl.classList.contains('mf-table') || (tbl.closest && tbl.closest('.mf-dashboard')))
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
				return normalizeText(cell.textContent);
			});
			if (headers.length >= 2) {
				setAttrIfChanged(tbl, 'data-mf-table', 'cards');
				setAttrIfChanged(titleRow, 'data-mf-table-head', '1');

				var page = (document.body && document.body.getAttribute('data-page')) || '';
				var isLeases = tbl.id === 'lease_status_table'
					|| tbl.id === 'lease6_status_table'
					|| tbl.id === 'leases6_status_table'
					|| tbl.classList.contains('leases')
					|| tbl.classList.contains('leases6');
				var isLeases6 = tbl.id === 'lease6_status_table'
					|| tbl.id === 'leases6_status_table'
					|| tbl.classList.contains('leases6');
				var isAssoc = tbl.classList.contains('assoclist') || tbl.id === 'wifi_assoclist_table';
				var isPackages = tbl.id === 'packages';
				var isStartupPage = page === 'admin-system-startup';
				var hideButtonTitles = page === 'admin-status-processes'
					|| page === 'admin-system-startup'
					|| page === 'admin-system-fstab';

				dataRows.forEach(function(row) {
					if (row.classList.contains('placeholder'))
						return;
					var cells = Array.from(row.children);
					if (cells.length === 1) {
						removeAttrIfPresent(cells[0], 'data-mf-empty');
						removeAttrIfPresent(cells[0], 'data-mf-inline-kv');
						setAttrIfChanged(cells[0], 'data-mf-span', 'full');
						return;
					}

					var visibleItems = [];
					var startupPair = isStartupPage && cells.length >= 2
						&& !cells[0].querySelector(BUTTON_SELECTOR)
						&& !cells[1].querySelector(BUTTON_SELECTOR);

					cells.forEach(function(cell, idx) {
						var hdr = headers[idx] || '';
						if (hdr && !cell.getAttribute('data-title'))
							cell.setAttribute('data-title', hdr);

						var txt = normalizeText(cell.textContent);
						if (isVisuallyEmptyCell(cell, txt)) {
							setAttrIfChanged(cell, 'data-mf-empty', '1');
							removeAttrIfPresent(cell, 'data-mf-span');
							removeAttrIfPresent(cell, 'data-mf-action-cell');
							removeAttrIfPresent(cell, 'data-mf-btn-tile');
							removeAttrIfPresent(cell, 'data-mf-hide-title');
							removeAttrIfPresent(cell, 'data-mf-inline-kv');
							return;
						}
						removeAttrIfPresent(cell, 'data-mf-empty');

						var buttons = cell.querySelectorAll(BUTTON_SELECTOR);
						var btnCount = buttons.length;
						var isSectionActions = cell.classList.contains('cbi-section-actions');
						var hasAction = isSectionActions
							|| cell.getAttribute('data-widget') === 'button'
							|| btnCount > 0;
						var isMultiBtn = !isSectionActions && btnCount >= 2;
						var btnLabel = btnCount === 1 ? buttonText(buttons[0]) : '';
						var isSingleBtnTile = !isSectionActions
							&& btnCount === 1
							&& !cell.querySelector(NON_BUTTON_INPUT_SELECTOR)
							&& (!txt || (btnLabel && txt.length <= btnLabel.length + 2));

						var hasComplexWidget = !!cell.querySelector(COMPLEX_WIDGET_SELECTOR);
						var preRuleFlow = !!cell.querySelector('.mf-rule-flow') || (cell.classList && cell.classList.contains('mf-rule-flow'));
						var preBreak = hasVisibleLineBreak(cell) || preRuleFlow;
						var isCombinedAssocRate = isAssoc && (idx === 4 || idx === 5) && (preBreak || txt.length > 24 || /\//.test(hdr));
						enhanceCellBrFlow(cell, isCombinedAssocRate);
						var hasRuleFlow = !!cell.querySelector('.mf-rule-flow') || (cell.classList && cell.classList.contains('mf-rule-flow'));
						var hasBreak = hasVisibleLineBreak(cell) || hasRuleFlow;
						var isLongText = txt.length > 24 || hasBreak;
						var hasBadge = !!cell.querySelector('.ifacebadge, .zonebadge, .mf-pill');
						var isCheckOnly = !!cell.querySelector('input[type="checkbox"], input[type="radio"]')
							&& !hasComplexWidget
							&& visualLen(txt) <= 12;

						var item = {
							cell: cell,
							idx: idx,
							hdr: hdr,
							txt: txt,
							btnLabel: btnLabel,
							kind: 'data',
							span: 'half',
							actionCell: '',
							btnTile: '',
							hideTitle: false,
							hasAction: hasAction,
							hasComplexWidget: hasComplexWidget,
							hasBreak: hasBreak,
							hasBadge: hasBadge,
							isCheckOnly: isCheckOnly
						};

						if (isSectionActions) {
							item.kind = 'actions';
							item.span = 'full';
						} else if (isMultiBtn) {
							item.kind = 'actions';
							item.span = 'full';
							item.actionCell = 'multi';
						} else if (isSingleBtnTile) {
							item.kind = 'btn';
							item.span = 'full';
						} else if (startupPair && idx === 0) {
							item.span = 'narrow';
						} else if (startupPair && idx === 1) {
							item.span = 'wide';
						} else {
							var forceFull = hasAction
								|| hasComplexWidget
								|| isLongText
								|| (isLeases && idx === 0)
								|| (isLeases6 && (idx === 1 || idx === 2))
								|| (isAssoc && (idx === 0 || idx === 2))
								|| isCombinedAssocRate
								|| (isPackages && (idx === 0 || idx === 3));
							item.span = forceFull ? 'full' : 'half';
						}

						visibleItems.push(item);
					});

					assignButtonTileRuns(visibleItems, hideButtonTitles);
					promoteOrphanHalfCells(visibleItems, isAssoc);

					visibleItems.forEach(function(item) {
						if (item.span === 'half')
							removeAttrIfPresent(item.cell, 'data-mf-span');
						else
							setAttrIfChanged(item.cell, 'data-mf-span', item.span);

						if (item.actionCell)
							setAttrIfChanged(item.cell, 'data-mf-action-cell', item.actionCell);
						else
							removeAttrIfPresent(item.cell, 'data-mf-action-cell');

						if (item.btnTile)
							setAttrIfChanged(item.cell, 'data-mf-btn-tile', item.btnTile);
						else
							removeAttrIfPresent(item.cell, 'data-mf-btn-tile');

						if (item.hideTitle)
							setAttrIfChanged(item.cell, 'data-mf-hide-title', '1');
						else
							removeAttrIfPresent(item.cell, 'data-mf-hide-title');

						var title = item.cell.getAttribute('data-title') || '';
						var canInlineKv = item.span === 'full'
							&& item.kind === 'data'
							&& title.length > 0
							&& !item.hideTitle
							&& !item.hasAction
							&& !item.hasComplexWidget
							&& !item.hasBreak
							&& hasSingleInlineValue(item.cell, item.txt)
							&& (
								item.isCheckOnly
								|| (item.hasBadge && visualLen(title) <= 16 && visualLen(item.txt) <= 38)
								|| (item.txt.length > 0 && visualLen(title) <= 16 && visualLen(item.txt) <= 24 && (visualLen(title) + visualLen(item.txt)) <= 36)
							);
						if (canInlineKv)
							setAttrIfChanged(item.cell, 'data-mf-inline-kv', '1');
						else
							removeAttrIfPresent(item.cell, 'data-mf-inline-kv');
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
			if (allTwoCol) {
				setAttrIfChanged(tbl, 'data-mf-table', 'kv');
				dataRows.forEach(function(r) {
					if (r.classList.contains('placeholder') || r.children.length !== 2) {
						removeAttrIfPresent(r, 'data-mf-kv-inline');
						return;
					}
					var kTxt = normalizeText(r.children[0].textContent);
					var vCell = r.children[1];
					var vTxt = normalizeText(vCell.textContent);
					var canInline = vTxt.length > 0
						&& !vCell.querySelector(COMPLEX_WIDGET_SELECTOR)
						&& !vCell.querySelector(BUTTON_SELECTOR)
						&& !hasVisibleLineBreak(vCell)
						&& visualLen(kTxt) <= 16
						&& visualLen(vTxt) <= 28
						&& (visualLen(kTxt) + visualLen(vTxt)) <= 38;
					if (canInline)
						setAttrIfChanged(r, 'data-mf-kv-inline', '1');
					else
						removeAttrIfPresent(r, 'data-mf-kv-inline');
				});
			}
		}
	}

	function annotateLuciTablesIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		var table = container.closest && container.closest('.table, table.table');
		if (table)
			annotateLuciTable(table);
		var list = container.querySelectorAll('.table, table.table');
		for (var i = 0; i < list.length; i++)
			annotateLuciTable(list[i]);
		var statusRoot = container.closest && container.closest('.ifacebox-body, .ifacebadge.large, .td[data-name="_stat"], .td[data-name="_ifacestat"]');
		enhanceStatusItemLists(statusRoot || container);
	}

	observeLuciContainers(annotateLuciTablesIn);
}
