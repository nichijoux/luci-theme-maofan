function mountThemeStatusPages(observeLuciContainers) {
	/* Search stays visible on small screens. Other conditions share one
	 * disclosure across firewall, route and process tables. */
	function initMobileFilters() {
		if (!/^admin-status-(?:routes|processes|iptables|nftables)$/.test(document.body && document.body.getAttribute('data-page') || '')) return;
		var seq = 0;
		function enhance(bar) {
			if (bar.querySelector('.mf-filter-toggle')) return;
			var row = bar.querySelector('.mf-fw-controls-top');
			var filters = bar.querySelector('.mf-fw-controls-filters');
			if (!row || !filters) return;

			var toggle = document.createElement('button');
			toggle.type = 'button';
			toggle.className = 'mf-filter-toggle';
			filters.id = filters.id || 'mf-status-filters-' + (++seq);
			toggle.setAttribute('aria-controls', filters.id);
			toggle.setAttribute('aria-expanded', 'false');
			var icon = createSvgIcon('M2 4h12M4 8h8M6 12h4');
			var label = document.createElement('span');
			toggle.appendChild(icon);
			toggle.appendChild(label);
			function update() {
				var count = filters.querySelectorAll('.mf-fw-chip.is-active[data-value]:not([data-value=""]):not([data-value="pid"])').length;
				setTextIfChanged(label, count ? '筛选 · ' + count : '筛选');
				toggle.classList.toggle('is-applied', !!count);
			}
			function expand(open) {
				toggle.setAttribute('aria-expanded', String(open));
				if (!open && filters.contains(document.activeElement)) toggle.focus({ preventScroll: true });
			}
			toggle.addEventListener('click', function() {
				expand(toggle.getAttribute('aria-expanded') !== 'true');
			});
			filters.addEventListener('click', update);
			filters.addEventListener('keydown', function(event) {
				if (event.key === 'Escape' && toggle.offsetWidth) expand(false);
			});
			row.insertBefore(toggle, row.querySelector('.mf-fw-controls-actions'));
			update();
		}
		observeLuciContainers(function(root) {
			if (!root || !root.closest) return;
			var controls = root.closest('.mf-fw-controls');
			if (controls) enhance(controls);
			else root.querySelectorAll('.mf-fw-controls').forEach(enhance);
		});
	}

	initMobileFilters();

	/* ============================================================================
	 * Status → Firewall (iptables / nftables) Target Column -> Soft Action Pills
	 * Page gated: zero work (no observer, no query) on every other page
	 * ============================================================================ */
	function initFirewallTargetPills() {
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (!/^admin-status-(?:iptables|nftables)/.test(page))
			return;

		var TARGET_LABELS = ['目标', 'target', '动作', 'action'];
		var INFO_TARGETS = ['RETURN', 'MASQUERADE', 'SNAT', 'DNAT', 'REDIRECT', 'TCPMSS', 'MARK', 'NOTRACK', 'LOG', 'FLOWOFFLOAD'];
		var CHAIN_NAME_RE = /^[A-Za-z0-9_.:-]+$/;

		function toneForTarget(txt) {
			if (txt === 'ACCEPT')
				return 'tone-ok';
			if (txt === 'DROP' || txt === 'REJECT' || txt === 'reject')
				return 'tone-danger';
			if (INFO_TARGETS.indexOf(txt) !== -1)
				return 'tone-info';
			if (CHAIN_NAME_RE.test(txt) && txt !== '-' && txt !== '--')
				return 'tone-muted';
			return null;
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

		function targetIndex(tbl) {
			var row = headerRowOf(tbl);
			if (!row)
				return -1;
			var cells = row.children;
			for (var i = 0; i < cells.length; i++) {
				var label = (cells[i].textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
				if (label && TARGET_LABELS.indexOf(label) !== -1)
					return i;
			}
			return -1;
		}

		/* Only rewrite plain text cells: skip widgets, links, badges and existing pills */
		function isPlainCell(cell) {
			if (!cell || cell.dataset.mfTargetPill)
				return false;
			return !cell.querySelector('a, button, input, select, textarea, img, svg, strong, em, code, .mf-pill, .btn, .cbi-button, .ifacebadge, .label, .cbi-tooltip, span[class]');
		}

		function decorateTable(tbl) {
			if (!tbl || tbl.nodeType !== 1)
				return;
			var idx = tbl._mfTargetIndex;
			if (idx == null || idx < 0) {
				idx = targetIndex(tbl);
				/* Only cache a positive hit: rows may still be rendering on first scan */
				if (idx >= 0)
					tbl._mfTargetIndex = idx;
			}
			if (idx < 0)
				return;

			var rows = tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr');
			for (var i = 0; i < rows.length; i++) {
				var row = rows[i];
				if (row.classList.contains('table-titles') || row.classList.contains('cbi-section-table-titles') || row.classList.contains('placeholder'))
					continue;

				var cell = row.children[idx];
				if (!isPlainCell(cell))
					continue;

				var txt = (cell.textContent || '').replace(/\s+/g, ' ').trim();
				if (!txt)
					continue;

				var tone = toneForTarget(txt);
				if (!tone)
					continue;

				var pill = document.createElement('span');
				pill.className = 'mf-pill is-mono ' + tone;
				pill.textContent = txt;
				cell.textContent = '';
				cell.appendChild(pill);
				cell.dataset.mfTargetPill = txt;
			}
		}

		function directButtonCount(el) {
			var count = 0;
			var kids = el.children || [];
			for (var i = 0; i < kids.length; i++) {
				var c = kids[i];
				if (c.tagName === 'BUTTON'
					|| (c.tagName === 'INPUT' && (c.type === 'button' || c.type === 'submit' || c.type === 'reset'))
					|| (c.classList && (c.classList.contains('btn') || c.classList.contains('cbi-button'))))
					count++;
			}
			return count;
		}

		function decorateFirewallToolbar(container) {
			var candidates = container.querySelectorAll('p, div');
			for (var i = 0; i < candidates.length; i++) {
				var el = candidates[i];
				if (el.id === 'view' || el.id === 'maincontent')
					continue;
				if (el.closest && el.closest('.mf-fw-controls, .mf-fw-empty-state'))
					continue;
				if (el.classList && (
					el.classList.contains('cbi-map')
					|| el.classList.contains('cbi-section')
					|| el.classList.contains('table')
					|| el.classList.contains('tr')
					|| el.classList.contains('td')
					|| el.classList.contains('cbi-page-actions')
					|| el.classList.contains('alert-message')
					|| el.classList.contains('modal')
				))
					continue;
				if (el.querySelector('.table, table, ul.cbi-tabmenu, ul.tabs'))
					continue;
				if (directButtonCount(el) < 2)
					continue;
				if (!el.classList.contains('mf-fw-toolbar'))
					el.classList.add('mf-fw-toolbar');

				var parent = el.parentElement;
				if (parent
					&& parent !== document.body
					&& parent.id !== 'view'
					&& parent.id !== 'maincontent'
					&& !parent.classList.contains('cbi-map')
					&& !parent.classList.contains('cbi-section')
					&& !parent.querySelector('.table, table, ul.cbi-tabmenu, ul.tabs')
					&& !parent.classList.contains('mf-fw-toolbar-wrap')) {
					parent.classList.add('mf-fw-toolbar-wrap');
				}
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			decorateFirewallToolbar(container);
			if (container.classList && container.classList.contains('table'))
				decorateTable(container);
			var list = container.querySelectorAll('.table');
			for (var i = 0; i < list.length; i++)
				decorateTable(list[i]);
		}

		observeLuciContainers(scan);
	}

	initFirewallTargetPills();

	/* ============================================================================
	 * Status → System Log / Kernel Log (syslog / dmesg) → Terminal Card Toolbar
	 * Page gated: zero work (no observer, no query, no timer) on every other page
	 * ============================================================================ */
	function initLogViewerToolbar() {
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (!/^admin-status-(?:logs(?:-|$)|(?:syslog|dmesg)(?:-|$))/.test(page))
			return;

		var LOG_SELECTOR = 'textarea#syslog, textarea#dmesg, #content_syslog textarea, #content_dmesg textarea';

		/* Split a log blob into lines, dropping the trailing empty line of a final newline */
		function toLines(text) {
			var lines = String(text || '').split(/\r?\n/);
			if (lines.length && lines[lines.length - 1] === '')
				lines.pop();
			return lines;
		}

		/* logread uses facility.level, dmesg may retain a numeric priority. */
		function isWarning(line) {
			var pri = /^\s*<(\d{1,3})>/.exec(line);
			if (pri)
				return (Number(pri[1]) & 7) <= 4;
			return /(?:^|\s)(?:[\w-]+\.|\[)(?:warn(?:ing)?|err(?:or)?|crit(?:ical)?|alert|emerg(?:ency)?|panic)(?:\]|\s|:|$)/i.test(line);
		}

		function makeButton(label, title) {
			var btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'mf-log-btn';
			btn.textContent = label;
			if (title)
				setTooltip(btn, title, 'top');
			return btn;
		}

		function enhance(el) {
			if (!el || el.nodeType !== 1 || el.tagName !== 'TEXTAREA')
				return;
			if (el.dataset.mfLogEnhanced === '1')
				return;
			/* Already wrapped by a previous run (e.g. container re-attach) */
			if (el.closest && el.closest('.mf-log-card')) {
				el.dataset.mfLogEnhanced = '1';
				return;
			}
			var parent = el.parentNode;
			if (!parent)
				return;

			var card = document.createElement('div');
			card.className = 'mf-log-card';

			var toolbar = document.createElement('div');
			toolbar.className = 'mf-log-toolbar';

			var left = document.createElement('div');
			left.className = 'mf-log-toolbar-left';

			var filter = document.createElement('input');
			filter.type = 'search';
			filter.className = 'mf-log-filter';
			filter.placeholder = '搜索日志';
			filter.setAttribute('aria-label', '搜索日志');
			filter.setAttribute('data-mf-slash-search', '1');
			filter.setAttribute('autocomplete', 'off');
			filter.setAttribute('spellcheck', 'false');

			var count = document.createElement('span');
			count.className = 'mf-pill mf-log-count';
			count.textContent = '0 行';

			var actions = document.createElement('div');
			actions.className = 'mf-log-toolbar-actions';

			var levelBtn = makeButton('警告及以上', '仅显示标有警告或更高级别的日志');
			levelBtn.setAttribute('aria-pressed', 'false');
			var wrapBtn = makeButton('换行', '自动换行');
			var bottomBtn = makeButton('到底部', '跳到日志末尾');
			var copyBtn = makeButton('复制', '复制当前显示的日志');
			copyBtn.setAttribute('aria-live', 'polite');

			left.appendChild(filter);
			left.appendChild(count);
			actions.appendChild(levelBtn);
			actions.appendChild(wrapBtn);
			actions.appendChild(bottomBtn);
			actions.appendChild(copyBtn);
			toolbar.appendChild(left);
			toolbar.appendChild(actions);

			/* Wrap in place: the textarea keeps id / readonly / wrap and all native handlers */
			parent.insertBefore(card, el);
			card.appendChild(toolbar);
			card.appendChild(el);

			if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby'))
				el.setAttribute('aria-label', /dmesg/.test(page) ? '内核日志' : '系统日志');
			el.classList.add('mf-log-textarea');
			el.dataset.mfLogEnhanced = '1';

			var rawText = '';
			var warningsOnly = false;
			var lastApplied = null;
			var isSoft = true;
			var copyTimer = null;

			el.wrap = 'soft';
			el.classList.add('is-wrap');
			wrapBtn.classList.add('is-active');
			wrapBtn.setAttribute('aria-pressed', 'true');

			var lines = [];
			function render() {
				/* LuCI writes new snapshots to the native textarea asynchronously. */
				if (el.value !== lastApplied) {
					rawText = el.value;
					lines = toLines(rawText);
				}
				var needle = filter.value.trim().toLowerCase();
				var filtering = !!needle || warningsOnly;
				var matches = filtering ? lines.filter(function(line) {
					return (!warningsOnly || isWarning(line)) && (!needle || line.toLowerCase().indexOf(needle) !== -1);
				}) : lines;
				var result = filtering ? matches.join('\n') : rawText;
				if (el.value !== result)
					el.value = result;
				lastApplied = el.value;
				el.placeholder = lines.length ? '无匹配日志' : '暂无日志';
				copyBtn.disabled = bottomBtn.disabled = !result;
				count.textContent = (filtering ? matches.length + ' / ' : '') + lines.length + ' 行';
			}

			filter.addEventListener('input', render);
			levelBtn.addEventListener('click', function() {
				warningsOnly = !warningsOnly;
				levelBtn.classList.toggle('is-active', warningsOnly);
				levelBtn.setAttribute('aria-pressed', String(warningsOnly));
				render();
			});

			wrapBtn.addEventListener('click', function() {
				isSoft = !isSoft;
				el.wrap = isSoft ? 'soft' : 'off';
				el.classList.toggle('is-wrap', isSoft);
				wrapBtn.classList.toggle('is-active', isSoft);
				wrapBtn.setAttribute('aria-pressed', String(isSoft));
			});

			bottomBtn.addEventListener('click', function() {
				el.scrollTop = el.scrollHeight;
			});

			copyBtn.addEventListener('click', function() {
				var text = el.value || '';

				function copyResult(ok) {
					copyBtn.textContent = ok ? '已复制' : '失败';
					copyBtn.classList.toggle('is-active', ok);
					if (!ok) {
						el.focus();
						el.select();
					}
					if (copyTimer)
						clearTimeout(copyTimer);
					copyTimer = setTimeout(function() {
						copyTimer = null;
						copyBtn.textContent = '复制';
						copyBtn.classList.remove('is-active');
					}, 1500);
				}

				function legacyCopy() {
					var ta = document.createElement('textarea');
					ta.value = text;
					ta.setAttribute('readonly', 'readonly');
					ta.style.position = 'fixed';
					ta.style.top = '-1000px';
					ta.style.opacity = '0';
					document.body.appendChild(ta);
					ta.select();
					var ok = false;
					try {
						ok = document.execCommand('copy');
					}
					catch (e) {
						ok = false;
					}
					document.body.removeChild(ta);
					copyResult(ok);
				}

				if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
					navigator.clipboard.writeText(text).then(function() { copyResult(true); }, legacyCopy);
					return;
				}
				legacyCopy();
			});

			render();

			var timer = setInterval(function() {
				if (!document.body.contains(el) || el.dataset.mfLogEnhanced !== '1') {
					clearInterval(timer);
					return;
				}
				if (el.value !== lastApplied)
					render();
			}, 700);
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches(LOG_SELECTOR))
				enhance(container);
			var list = container.querySelectorAll(LOG_SELECTOR);
			for (var i = 0; i < list.length; i++)
				enhance(list[i]);
		}

		observeLuciContainers(scan);
	}

	initLogViewerToolbar();

	/* ============================================================================
	 * Status → Routes: neighbor states and interface pills
	 * Page gated: no table queries or observers outside the routes page
	 * ============================================================================ */
	function initStatusRoutesPills() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-status-routes')
			return;

		var STATE_TONES = {
			REACHABLE: 'tone-ok',
			STALE: 'tone-warn',
			DELAY: 'tone-warn',
			PROBE: 'tone-warn',
			FAILED: 'tone-danger',
			INCOMPLETE: 'tone-danger',
			PERMANENT: 'tone-info',
			NOARP: 'tone-info'
		};
		var INTERFACE_HEADER = /接口|interface|设备|device/i;
		var INTERFACE_NAME = /^[a-zA-Z0-9_.:-]{1,24}$/;

		function rowCells(row) {
			var cells = [];
			for (var i = 0; i < row.children.length; i++) {
				var cell = row.children[i];
				if (cell.tagName === 'TD' || cell.tagName === 'TH' ||
					(cell.classList && (cell.classList.contains('td') || cell.classList.contains('th'))))
					cells.push(cell);
			}
			return cells;
		}

		function setPill(cell, text, tone) {
			var pill = document.createElement('span');
			pill.className = 'mf-pill is-mono ' + tone;
			pill.textContent = text;
			cell.textContent = '';
			cell.appendChild(pill);
			cell.dataset.mfRoutePill = text;
		}

		function decorateTable(table) {
			var rows = table.querySelectorAll('.tr, tr');
			var headerLabels = [];
			for (var r = 0; r < rows.length; r++) {
				var cells = rowCells(rows[r]);
				if (!cells.length)
					continue;
				var isHeader = false;
				for (var h = 0; h < cells.length; h++) {
					if (cells[h].tagName === 'TH' || (cells[h].classList && cells[h].classList.contains('th'))) {
						isHeader = true;
						break;
					}
				}
				if (isHeader) {
					headerLabels = cells.map(function(cell) { return cell.textContent.trim(); });
					continue;
				}

				for (var c = 0; c < cells.length; c++) {
					var cell = cells[c];
					if (cell.children.length)
						continue;
					var text = String(cell.textContent || '').trim();
					if (!text)
						continue;

					var state = text.toUpperCase();
					var tone = Object.prototype.hasOwnProperty.call(STATE_TONES, state) ? STATE_TONES[state] : '';
					if (tone) {
						setPill(cell, text, tone);
						continue;
					}

					var label = cell.getAttribute('data-title') || headerLabels[c] || '';
					if (INTERFACE_HEADER.test(label) && text !== '-' && INTERFACE_NAME.test(text))
						setPill(cell, text, 'tone-muted');
				}
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches('.table, table.table'))
				decorateTable(container);
			var tables = container.querySelectorAll('.table, table.table');
			for (var i = 0; i < tables.length; i++)
				decorateTable(tables[i]);
		}

		observeLuciContainers(scan);
	}

	initStatusRoutesPills();

	/* ============================================================================
	 * Status → Realtime Connections: protocol pills
	 * Page gated: no table queries or observers outside the connections page
	 * ============================================================================ */
	function initRealtimeConnectionPills() {
		if (!document.body || document.body.getAttribute('data-page') !== 'admin-status-realtime-connections')
			return;

		var PROTOCOL_TONES = {
			TCP: 'tone-info',
			UDP: 'tone-ok',
			ICMP: 'tone-warn',
			ICMPV6: 'tone-warn',
			IPV4: 'tone-muted',
			IPV6: 'tone-muted'
		};

		function decorateTable(table) {
			if (table.hasAttribute('data-mf-paged')) return;
			var cells = table.querySelectorAll('.td, td');
			for (var i = 0; i < cells.length; i++) {
				var cell = cells[i];
				if (cell.children.length)
					continue;
				var rawText = String(cell.textContent || '').trim();
				if (!rawText)
					continue;

				var protocol = rawText.toUpperCase();
				var tone = Object.prototype.hasOwnProperty.call(PROTOCOL_TONES, protocol) ? PROTOCOL_TONES[protocol] : '';
				if (!tone)
					continue;

				var pill = document.createElement('span');
				pill.className = 'mf-pill is-mono ' + tone;
				pill.textContent = protocol;
				cell.textContent = '';
				cell.appendChild(pill);
				cell.dataset.mfRealtimePill = protocol;
			}
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.matches && container.matches('.table:not(.mf-rt-stats), #connections'))
				decorateTable(container);
			var tables = container.querySelectorAll('.table:not(.mf-rt-stats), #connections');
			for (var i = 0; i < tables.length; i++)
				decorateTable(tables[i]);
		}

		observeLuciContainers(scan);
	}

	initRealtimeConnectionPills();

	/* ============================================================================
	 * Action Button Label Polish (e.g. "配置..." / "配置…" -> "配置")
	 * ============================================================================ */
	function initActionButtonLabelPolish() {
		var ELLIPSIS_LABEL_RE = /^(配置|Configure)(?:\.\.\.|…)$/;

		function polish(container) {
			if (!container || container.nodeType !== 1)
				return;
			var selector = '.cbi-section-actions button, .cbi-section-actions .cbi-button, .cbi-section-actions .btn';
			var btns = Array.from(container.querySelectorAll(selector));
			if (container.matches && container.matches(selector))
				btns.unshift(container);
			for (var i = 0; i < btns.length; i++) {
				var btn = btns[i];
				if (btn.children && btn.children.length)
					continue;
				var raw = String(btn.textContent || '').trim();
				var m = raw.match(ELLIPSIS_LABEL_RE);
				if (m)
					btn.textContent = m[1];
			}
		}

		observeLuciContainers(polish);
	}

	initActionButtonLabelPolish();

	/* ============================================================================
	 * Status → Overview: Memory & Storage Progress Bars -> SVG Ring Metric Cards
	 * Page gated: zero work (no observer, no query) outside admin-status-overview
	 * ============================================================================ */
	function initOverviewResourceRings() {
		function isOverviewPage() {
			var page = (document.body && (document.body.getAttribute('data-page')
				|| (document.body.dataset && document.body.dataset.page))) || '';
			if (page === 'admin-status-overview')
				return true;
			var path = (typeof window !== 'undefined' && window.location && window.location.pathname) || '';
			return /\/admin\/status\/overview\/?$/.test(path);
		}

		if (!isOverviewPage())
			return;

		var MEMORY_HEADING_RE = /(?:内存|內存|memory|\bram\b)/i;
		var STORAGE_HEADING_RE = /(?:存储|存儲|磁盘|磁碟|storage|disk)/i;
		var MEMORY_ROW_RE = /(?:总可用|總可用|total\s*available|已使用|已用|已缓冲|已緩衝|buffered|已缓存|已緩存|cached|交换|交換|swap)/i;
		var STORAGE_ROW_RE = /(?:磁盘空间|磁碟空間|disk\s*space|临时空间|臨時空間|temp(?:orary)?\s*space|overlay|tmpfs|rootfs|^\/)/i;
		var AVAIL_LABEL_RE = /(?:总可用|總可用|可用|空闲|空閒|available|\bfree\b)/i;
		var BUFFER_LABEL_RE = /(?:缓冲|緩衝|buffer)/i;
		var CACHE_LABEL_RE = /(?:缓存|緩存|cache)/i;
		var INTERACTIVE_RE = 'button, input, select, textarea, a';

		function directChildren(el) {
			return Array.prototype.slice.call((el && el.children) || []);
		}

		function sectionHeadingText(section) {
			var kids = directChildren(section);
			for (var i = 0; i < kids.length; i++) {
				var tag = kids[i].tagName;
				if (tag === 'H3' || tag === 'LEGEND' || tag === 'H4')
					return normalizeText(kids[i].textContent);
			}
			return '';
		}

		function tableDataRows(table) {
			var rows = [];
			var candidates = table.querySelectorAll('.tr, tr');
			for (var i = 0; i < candidates.length; i++) {
				var row = candidates[i];
				if (row.closest && row.closest('.table, table.table') !== table)
					continue;
				if (row.classList && (row.classList.contains('table-titles')
					|| row.classList.contains('cbi-section-table-titles')
					|| row.classList.contains('placeholder')))
					continue;
				var cells = directChildren(row).filter(function(c) {
					return c.tagName === 'TD' || c.tagName === 'TH'
						|| (c.classList && (c.classList.contains('td') || c.classList.contains('th')));
				});
				if (!cells.length)
					continue;
				var isHeader = cells.some(function(c) {
					return c.tagName === 'TH' || (c.classList && c.classList.contains('th'));
				});
				if (isHeader)
					continue;
				rows.push(cells);
			}
			return rows;
		}

		function parseBarMetric(label, bar) {
			var rawTitle = normalizeText(bar.getAttribute('title') || '');
			var percent = null;
			var kids = directChildren(bar);
			for (var i = 0; i < kids.length; i++) {
				if (kids[i].tagName === 'DIV' && kids[i].style && kids[i].style.width) {
					var wm = String(kids[i].style.width).match(/(\d+(?:\.\d+)?)\s*%/);
					if (wm) {
						percent = parseFloat(wm[1]);
						break;
					}
				}
			}
			if (percent === null) {
				var tm = rawTitle.match(/\(\s*(\d+(?:\.\d+)?)\s*%\s*\)/) || rawTitle.match(/(\d+(?:\.\d+)?)\s*%/);
				if (tm)
					percent = parseFloat(tm[1]);
			}
			if (percent !== null && Number.isFinite(percent))
				percent = Math.max(0, Math.min(100, percent));
			else
				percent = null;

			var clean = rawTitle.replace(/\s*\(\s*\d+(?:\.\d+)?\s*%\s*\)\s*$/, '').trim();
			var leadPct = clean.match(/^\d+(?:\.\d+)?\s*%\s*\((.+)\)$/);
			if (leadPct)
				clean = leadPct[1].trim();
			var usedText = '';
			var totalText = '';
			var slash = clean.indexOf('/');
			if (slash !== -1) {
				usedText = clean.slice(0, slash).trim();
				var right = clean.slice(slash + 1).trim();
				totalText = right ? ('/ ' + right) : '';
			} else if (clean && !/^\d+(?:\.\d+)?\s*%$/.test(clean)) {
				usedText = clean;
			}

			return {
				label: label,
				rawTitle: rawTitle,
				percent: percent,
				usedText: usedText,
				totalText: totalText
			};
		}

		function extractProgressTable(table) {
			var rows = tableDataRows(table);
			if (!rows.length)
				return null;
			var items = [];
			for (var i = 0; i < rows.length; i++) {
				var cells = rows[i];
				if (cells.length !== 2)
					return null;
				var bar = cells[1].querySelector('.cbi-progressbar');
				if (!bar || cells[1].querySelector(INTERACTIVE_RE))
					return null;
				var label = normalizeText(cells[0].textContent);
				if (!label)
					return null;
				items.push(parseBarMetric(label, bar));
			}
			return items;
		}

		function classifySection(section, items) {
			var heading = sectionHeadingText(section);
			if (heading) {
				if (MEMORY_HEADING_RE.test(heading))
					return 'memory';
				if (STORAGE_HEADING_RE.test(heading))
					return 'storage';
				return null;
			}
			if (items.every(function(item) { return MEMORY_ROW_RE.test(item.label); }))
				return 'memory';
			if (items.every(function(item) { return STORAGE_ROW_RE.test(item.label); }))
				return 'storage';
			return null;
		}

		function resolveTone(label, percent) {
			if (percent === null)
				return 'unknown';
			if (BUFFER_LABEL_RE.test(label))
				return 'buffer';
			if (CACHE_LABEL_RE.test(label))
				return 'cache';
			if (AVAIL_LABEL_RE.test(label)) {
				if (percent <= 10)
					return 'danger';
				if (percent <= 25)
					return 'warn';
				return 'ok';
			}
			if (percent >= 90)
				return 'danger';
			if (percent >= 75)
				return 'warn';
			return 'accent';
		}

		function createRingCard() {
			var card = document.createElement('div');
			card.className = 'mf-ov-ring-card tone-unknown';
			card.setAttribute('role', 'listitem');

			var track = createSvgEl('circle', {
				'class': 'mf-ov-ring-track', cx: '30', cy: '30', r: '24'
			});
			var arc = createSvgEl('circle', {
				'class': 'mf-ov-ring-arc', cx: '30', cy: '30', r: '24',
				pathLength: '100', 'stroke-dasharray': '100 100',
				'stroke-dashoffset': '100', transform: 'rotate(-90 30 30)',
				visibility: 'hidden'
			});
			var pct = createSvgEl('text', {
				'class': 'mf-ov-ring-pct', x: '30', y: '30',
				'text-anchor': 'middle', 'dominant-baseline': 'central'
			});
			pct.textContent = '—';

			var svg = createSvgEl('svg', {
				'class': 'mf-ov-ring-svg', viewBox: '0 0 60 60', width: '58', height: '58',
				'aria-hidden': 'true', focusable: 'false'
			});
			svg.appendChild(track);
			svg.appendChild(arc);
			svg.appendChild(pct);

			var info = document.createElement('div');
			info.className = 'mf-ov-ring-info';

			var head = document.createElement('div');
			head.className = 'mf-ov-ring-head';
			var dot = document.createElement('span');
			dot.className = 'mf-ov-ring-dot';
			dot.setAttribute('aria-hidden', 'true');
			var labelEl = document.createElement('span');
			labelEl.className = 'mf-ov-ring-label';
			head.appendChild(dot);
			head.appendChild(labelEl);

			var meta = document.createElement('div');
			meta.className = 'mf-ov-ring-meta';
			var usedEl = document.createElement('span');
			usedEl.className = 'mf-ov-ring-used';
			var totalEl = document.createElement('span');
			totalEl.className = 'mf-ov-ring-total';
			meta.appendChild(usedEl);
			meta.appendChild(totalEl);

			info.appendChild(head);
			info.appendChild(meta);
			card.appendChild(svg);
			card.appendChild(info);

			return {
				el: card,
				arc: arc,
				pct: pct,
				label: labelEl,
				meta: meta,
				used: usedEl,
				total: totalEl,
				sig: ''
			};
		}

		function updateRingCard(ref, item) {
			var tone = resolveTone(item.label, item.percent);
			var pctDisplay = item.percent === null ? '—' : (Math.round(item.percent) + '%');
			var offset = item.percent === null ? '100' : (100 - item.percent).toFixed(3);
			var vis = item.percent !== null && item.percent > 0 ? 'visible' : 'hidden';
			var desc = item.label + '：' + (item.rawTitle || pctDisplay);
			var sig = tone + '|' + pctDisplay + '|' + offset + '|' + item.label + '|' + item.usedText + '|' + item.totalText + '|' + desc;
			if (ref.sig === sig)
				return;
			ref.sig = sig;

			ref.el.className = 'mf-ov-ring-card tone-' + tone;
			setTooltip(ref.el, desc, 'top');
			setAttrIfChanged(ref.el, 'aria-label', desc);
			setAttrIfChanged(ref.arc, 'stroke-dashoffset', offset);
			setAttrIfChanged(ref.arc, 'visibility', vis);
			setTextIfChanged(ref.pct, pctDisplay);
			setTextIfChanged(ref.label, item.label);

			var hasMeta = Boolean(item.usedText || item.totalText);
			ref.meta.hidden = !hasMeta;
			setTextIfChanged(ref.used, item.usedText);
			setTextIfChanged(ref.total, item.totalText);
			ref.total.hidden = !item.totalText;
		}

		function findDirectGrid(section) {
			var kids = directChildren(section);
			for (var i = 0; i < kids.length; i++) {
				if (kids[i].classList && kids[i].classList.contains('mf-ov-rings'))
					return kids[i];
			}
			return null;
		}

		function resolveSourceNode(section, table, matchedTables) {
			var parent = table.parentElement;
			if (parent && parent !== section && parent.parentElement === section && parent.tagName === 'DIV') {
				var onlyMatched = directChildren(parent).every(function(child) {
					return matchedTables.indexOf(child) !== -1;
				});
				if (onlyMatched)
					return parent;
			}
			return table;
		}

		function clearSection(section) {
			var grid = findDirectGrid(section);
			if (grid && grid.parentNode)
				grid.parentNode.removeChild(grid);
			removeAttrIfPresent(section, 'data-mf-ov-rings');
			var hidden = section.querySelectorAll('[data-mf-ov-source="1"]');
			for (var i = 0; i < hidden.length; i++) {
				if (!hidden[i].closest || hidden[i].closest('.cbi-section') === section)
					removeAttrIfPresent(hidden[i], 'data-mf-ov-source');
			}
		}

		function enhanceSection(section) {
			if (!section || section.nodeType !== 1)
				return;
			// Some builds place a port grid below memory instead of a storage table.
			// Match both the heading and native structure so plugin grids stay intact.
			if (/网口信息|網口資訊|以太网端口|(?:ethernet|network) ports?|port status/i.test(sectionHeadingText(section))) {
				var ports = section.querySelector('div[style*="grid-template-columns"]');
				if (ports && ports.firstElementChild) {
					setAttrIfChanged(section, 'data-mf-ov-ports', '1');
					ports.classList.add('mf-ov-port-grid');
				}
			}
			var allTables = section.querySelectorAll('.table, table.table');
			var matchedTables = [];
			var items = [];
			for (var i = 0; i < allTables.length; i++) {
				var tbl = allTables[i];
				if (tbl.closest && tbl.closest('.cbi-section') !== section)
					continue;
				if (tbl.closest && tbl.closest('.mf-ov-rings'))
					continue;
				var extracted = extractProgressTable(tbl);
				if (extracted && extracted.length) {
					matchedTables.push(tbl);
					for (var j = 0; j < extracted.length; j++)
						items.push(extracted[j]);
				}
			}

			if (!items.length) {
				if (section.getAttribute('data-mf-ov-rings'))
					clearSection(section);
				return;
			}

			var kind = classifySection(section, items);
			if (!kind) {
				if (section.getAttribute('data-mf-ov-rings'))
					clearSection(section);
				return;
			}

			var sourceNodes = [];
			for (var t = 0; t < matchedTables.length; t++) {
				var src = resolveSourceNode(section, matchedTables[t], matchedTables);
				if (sourceNodes.indexOf(src) === -1) {
					sourceNodes.push(src);
					setAttrIfChanged(src, 'data-mf-ov-source', '1');
				}
			}
			var prevHidden = section.querySelectorAll('[data-mf-ov-source="1"]');
			for (var h = 0; h < prevHidden.length; h++) {
				if (sourceNodes.indexOf(prevHidden[h]) === -1
					&& (!prevHidden[h].closest || prevHidden[h].closest('.cbi-section') === section))
					removeAttrIfPresent(prevHidden[h], 'data-mf-ov-source');
			}

			var grid = findDirectGrid(section);
			if (!grid) {
				grid = document.createElement('div');
				grid.className = 'mf-ov-rings';
				grid.setAttribute('role', 'list');
				grid._mfCards = [];
				var anchor = sourceNodes[sourceNodes.length - 1];
				if (anchor && anchor.parentElement === section)
					section.insertBefore(grid, anchor.nextSibling);
				else
					section.appendChild(grid);
			}
			setAttrIfChanged(section, 'data-mf-ov-rings', kind);
			setAttrIfChanged(grid, 'data-mf-ov-kind', kind);
			setAttrIfChanged(grid, 'data-count', String(items.length));

			var cards = grid._mfCards || [];
			while (cards.length < items.length) {
				var cardRef = createRingCard();
				cards.push(cardRef);
				grid.appendChild(cardRef.el);
			}
			while (cards.length > items.length) {
				var removed = cards.pop();
				if (removed && removed.el && removed.el.parentNode === grid)
					grid.removeChild(removed.el);
			}
			grid._mfCards = cards;

			for (var k = 0; k < items.length; k++)
				updateRingCard(cards[k], items[k]);
		}

		function scan(container) {
			if (!container || container.nodeType !== 1)
				return;
			if (container.closest && container.closest('.mf-ov-rings'))
				return;
			var sec = (container.matches && container.matches('.cbi-section'))
				? container
				: (container.closest && container.closest('.cbi-section'));
			if (sec)
				enhanceSection(sec);
			if (container.querySelectorAll) {
				var list = container.querySelectorAll('.cbi-section');
				for (var i = 0; i < list.length; i++)
					enhanceSection(list[i]);
			}
		}

		observeLuciContainers(scan);
	}

	initOverviewResourceRings();
}
