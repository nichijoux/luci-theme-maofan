function mountThemeStatusPages(observeLuciContainers) {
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

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initFirewallTargetPills();

	/* ============================================================================
	 * Status → System Log / Kernel Log (syslog / dmesg) → Terminal Card Toolbar
	 * Page gated: zero work (no observer, no query, no timer) on every other page
	 * ============================================================================ */
	function initLogViewerToolbar() {
		var page = (document.body && document.body.getAttribute('data-page')) || '';
		if (!/^admin-status-(?:syslog|dmesg)/.test(page))
			return;

		var LOG_SELECTOR = '#syslog, #content_syslog textarea';

		/* Split a log blob into lines, dropping the trailing empty line of a final newline */
		function toLines(text) {
			var lines = String(text || '').split(/\r?\n/);
			if (lines.length && lines[lines.length - 1] === '')
				lines.pop();
			return lines;
		}

		function makeButton(label, title) {
			var btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'mf-log-btn';
			btn.textContent = label;
			if (title)
				btn.title = title;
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
			filter.placeholder = '过滤日志关键字...';
			filter.setAttribute('aria-label', '过滤日志关键字');
			filter.setAttribute('autocomplete', 'off');
			filter.setAttribute('spellcheck', 'false');

			var count = document.createElement('span');
			count.className = 'mf-pill mf-log-count';
			count.textContent = '0 行';

			var actions = document.createElement('div');
			actions.className = 'mf-log-toolbar-actions';

			var wrapBtn = makeButton('自动换行', '切换日志自动换行');
			var bottomBtn = makeButton('滚到底部', '跳转到日志末尾');
			var copyBtn = makeButton('复制', '复制当前日志内容');

			left.appendChild(filter);
			left.appendChild(count);
			actions.appendChild(wrapBtn);
			actions.appendChild(bottomBtn);
			actions.appendChild(copyBtn);
			toolbar.appendChild(left);
			toolbar.appendChild(actions);

			/* Wrap in place: the textarea keeps id / readonly / wrap and all native handlers */
			parent.insertBefore(card, el);
			card.appendChild(toolbar);
			card.appendChild(el);

			el.classList.add('mf-log-textarea');
			el.dataset.mfLogEnhanced = '1';

			var rawText = '';
			var keyword = '';
			var lastApplied = null;
			var isSoft = true;
			var copyTimer = null;

			el.wrap = 'soft';
			el.classList.add('is-wrap');
			wrapBtn.classList.add('is-active');
			wrapBtn.setAttribute('aria-pressed', 'true');

			/* Render el.value from rawText, honouring the current filter keyword */
			function render() {
				var text = String(rawText || '');
				var lines = toLines(text);
				var total = lines.length;

				if (!keyword) {
					el.value = text;
					lastApplied = el.value;
					count.textContent = total + ' 行';
					return;
				}

				var needle = keyword.toLowerCase();
				var matched = [];
				for (var i = 0; i < lines.length; i++) {
					if (lines[i].toLowerCase().indexOf(needle) !== -1)
						matched.push(lines[i]);
				}
				el.value = matched.join('\n');
				lastApplied = el.value;
				count.textContent = matched.length + ' / ' + total + ' 行';
			}

			/* Pick up asynchronous LuCI log writes (poll / XHR) without fighting our own writes */
			function sync(force) {
				var value = el.value;
				if (!force && value === lastApplied)
					return;
				rawText = value;
				render();
			}

			filter.addEventListener('input', function() {
				if (el.value !== lastApplied)
					rawText = el.value;
				keyword = String(filter.value || '').trim();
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

				function copied() {
					copyBtn.textContent = '已复制';
					copyBtn.classList.add('is-active');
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
					if (ok)
						copied();
				}

				if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
					navigator.clipboard.writeText(text).then(copied, legacyCopy);
					return;
				}
				legacyCopy();
			});

			sync(true);

			/* LuCI fills the textarea after render: re-read once the DOM settles */
			setTimeout(function() { sync(false); }, 200);
			setTimeout(function() { sync(false); }, 800);

			var timer = setInterval(function() {
				if (!document.body.contains(el) || el.dataset.mfLogEnhanced !== '1') {
					clearInterval(timer);
					return;
				}
				sync(false);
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

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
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

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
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

		observeLuciContainers(function(target) {
			scan(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					scan(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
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
			var btns = container.querySelectorAll('.cbi-section-actions button, .cbi-section-actions .cbi-button, .cbi-section-actions .btn');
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

		observeLuciContainers(function(target) {
			polish(target);
			if (typeof MutationObserver !== 'function')
				return;
			var pending = false;
			new MutationObserver(function() {
				if (pending)
					return;
				pending = true;
				requestAnimationFrame(function() {
					pending = false;
					polish(target);
				});
			}).observe(target, { childList: true, subtree: true });
		});
	}

	initActionButtonLabelPolish();
}
