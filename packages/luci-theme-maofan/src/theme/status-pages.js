function mountThemeStatusPages(observeLuciContainers) {
	const page = document.body?.getAttribute('data-page') || '';

	function setPill(cell, text, tone, key) {
		const pill = document.createElement('span');
		pill.className = `mf-pill is-mono ${tone}`;
		pill.textContent = text;
		cell.textContent = '';
		cell.appendChild(pill);
		cell.dataset[key] = text;
	}

	function scanSelector(c, selector, fn) {
		if (!c || c.nodeType !== 1) return;
		if (c.matches?.(selector)) fn(c);
		c.querySelectorAll(selector).forEach(fn);
	}

	/* 1. Status -> Firewall (iptables / nftables) Target Pills & Mobile Toolbar */
	if (/^admin-status-(?:iptables|nftables)/.test(page)) {
		const TARGET_LABELS = ['目标', 'target', '动作', 'action'];
		const INFO_TARGETS = ['RETURN', 'MASQUERADE', 'SNAT', 'DNAT', 'REDIRECT', 'TCPMSS', 'MARK', 'NOTRACK', 'LOG', 'FLOWOFFLOAD'];
		const SKIP_CLS = ['cbi-map', 'cbi-section', 'table', 'tr', 'td', 'cbi-page-actions', 'alert-message', 'modal'];
		const PLAIN_EXCLUDE = 'a, button, input, select, textarea, img, svg, strong, em, code, .mf-pill, .btn, .cbi-button, .ifacebadge, .label, .cbi-tooltip, span[class]';

		const toneForTarget = txt => txt === 'ACCEPT' ? 'tone-ok'
			: (txt === 'DROP' || txt === 'REJECT' || txt === 'reject') ? 'tone-danger'
			: INFO_TARGETS.includes(txt) ? 'tone-info'
			: (/^[A-Za-z0-9_.:-]+$/.test(txt) && txt !== '-' && txt !== '--') ? 'tone-muted' : null;

		function targetIndex(tbl) {
			const row = tbl.querySelector(':scope > thead > tr, :scope > .tr.table-titles, :scope > .tr.cbi-section-table-titles, :scope > tbody > tr.table-titles, :scope > tbody > tr.cbi-section-table-titles, :scope > tr.table-titles, :scope > tr.cbi-section-table-titles');
			if (!row) return -1;
			return [...row.children].findIndex(c => TARGET_LABELS.includes((c.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()));
		}

		function decorateFirewallTable(tbl) {
			if (!tbl || tbl.nodeType !== 1) return;
			let idx = tbl._mfTargetIndex;
			if (idx == null || idx < 0) { idx = targetIndex(tbl); if (idx >= 0) tbl._mfTargetIndex = idx; }
			if (idx < 0) return;
			for (const row of tbl.querySelectorAll(':scope > .tr, :scope > tbody > tr, :scope > tr')) {
				if (row.classList.contains('table-titles') || row.classList.contains('cbi-section-table-titles') || row.classList.contains('placeholder')) continue;
				const cell = row.children[idx];
				if (!cell || cell.dataset.mfTargetPill || cell.querySelector(PLAIN_EXCLUDE)) continue;
				const txt = (cell.textContent || '').replace(/\s+/g, ' ').trim();
				const tone = txt && toneForTarget(txt);
				if (tone) setPill(cell, txt, tone, 'mfTargetPill');
			}
		}

		function decorateFirewallToolbar(container) {
			for (const el of container.querySelectorAll('p, div')) {
				if (el.id === 'view' || el.id === 'maincontent' || el.closest?.('.mf-fw-controls, .mf-fw-empty-state')
					|| SKIP_CLS.some(c => el.classList?.contains(c))
					|| el.querySelector('.table, table, ul.cbi-tabmenu, ul.tabs')) continue;
				const btns = [...(el.children || [])].filter(c => c.tagName === 'BUTTON'
					|| (c.tagName === 'INPUT' && /^(button|submit|reset)$/.test(c.type))
					|| c.classList?.contains('btn') || c.classList?.contains('cbi-button')).length;
				if (btns < 2) continue;
				el.classList.add('mf-fw-toolbar');
				const p = el.parentElement;
				if (p && p !== document.body && p.id !== 'view' && p.id !== 'maincontent'
					&& !p.classList.contains('cbi-map') && !p.classList.contains('cbi-section')
					&& !p.querySelector('.table, table, ul.cbi-tabmenu, ul.tabs'))
					p.classList.add('mf-fw-toolbar-wrap');
			}
		}

		observeLuciContainers(c => {
			if (!c || c.nodeType !== 1) return;
			decorateFirewallToolbar(c);
			scanSelector(c, '.table', decorateFirewallTable);
		});
	}

	/* 2. Status -> System Log / Kernel Log (syslog / dmesg) Terminal Card Toolbar */
	if (/^admin-status-(?:syslog|dmesg)/.test(page)) {
		const mk = (tag, cls, text, kids) => {
			const n = document.createElement(tag);
			if (cls) n.className = cls;
			if (text != null) n.textContent = text;
			kids?.forEach(k => n.appendChild(k));
			return n;
		};
		const mkBtn = (label, title) => Object.assign(mk('button', 'mf-log-btn', label), { type: 'button', title });
		const toLines = text => { const l = String(text || '').split(/\r?\n/); if (l.length && l[l.length - 1] === '') l.pop(); return l; };

		function enhanceLog(el) {
			if (!el || el.nodeType !== 1 || el.tagName !== 'TEXTAREA' || el.dataset.mfLogEnhanced === '1') return;
			if (el.closest?.('.mf-log-card')) { el.dataset.mfLogEnhanced = '1'; return; }
			if (!el.parentNode) return;

			const filter = Object.assign(mk('input', 'mf-log-filter'), { type: 'search', placeholder: '过滤日志关键字...' });
			filter.setAttribute('aria-label', '过滤日志关键字');
			filter.setAttribute('autocomplete', 'off');
			filter.setAttribute('spellcheck', 'false');

			const count = mk('span', 'mf-pill mf-log-count', '0 行');
			const wrapBtn = mkBtn('自动换行', '切换日志自动换行');
			const bottomBtn = mkBtn('滚到底部', '跳转到日志末尾');
			const copyBtn = mkBtn('复制', '复制当前日志内容');
			const toolbar = mk('div', 'mf-log-toolbar', null, [
				mk('div', 'mf-log-toolbar-left', null, [filter, count]),
				mk('div', 'mf-log-toolbar-actions', null, [wrapBtn, bottomBtn, copyBtn])
			]);
			const card = mk('div', 'mf-log-card');
			el.parentNode.insertBefore(card, el);
			card.appendChild(toolbar); card.appendChild(el);
			el.classList.add('mf-log-textarea', 'is-wrap');
			el.dataset.mfLogEnhanced = '1'; el.wrap = 'soft';
			wrapBtn.classList.add('is-active');
			wrapBtn.setAttribute('aria-pressed', 'true');

			let rawText = '', keyword = '', lastApplied = null, isSoft = true, copyTimer = null;
			function render() {
				const text = String(rawText || ''), lines = toLines(text), total = lines.length;
				if (!keyword) { el.value = text; lastApplied = el.value; count.textContent = `${total} 行`; return; }
				const needle = keyword.toLowerCase(), matched = lines.filter(l => l.toLowerCase().includes(needle));
				el.value = matched.join('\n'); lastApplied = el.value;
				count.textContent = `${matched.length} / ${total} 行`;
			}
			const sync = force => { if (force || el.value !== lastApplied) { rawText = el.value; render(); } };

			filter.addEventListener('input', () => { if (el.value !== lastApplied) rawText = el.value; keyword = String(filter.value || '').trim(); render(); });
			wrapBtn.addEventListener('click', () => {
				isSoft = !isSoft; el.wrap = isSoft ? 'soft' : 'off';
				el.classList.toggle('is-wrap', isSoft); wrapBtn.classList.toggle('is-active', isSoft);
				wrapBtn.setAttribute('aria-pressed', String(isSoft));
			});
			bottomBtn.addEventListener('click', () => { el.scrollTop = el.scrollHeight; });
			copyBtn.addEventListener('click', () => {
				const text = el.value || '';
				const copied = () => {
					copyBtn.textContent = '已复制'; copyBtn.classList.add('is-active');
					clearTimeout(copyTimer);
					copyTimer = setTimeout(() => { copyTimer = null; copyBtn.textContent = '复制'; copyBtn.classList.remove('is-active'); }, 1500);
				};
				const legacyCopy = () => {
					const ta = Object.assign(document.createElement('textarea'), { value: text });
					ta.setAttribute('readonly', 'readonly');
					Object.assign(ta.style, { position: 'fixed', top: '-1000px', opacity: '0' });
					document.body.appendChild(ta); ta.select();
					let ok = false; try { ok = document.execCommand('copy'); } catch {}
					document.body.removeChild(ta);
					if (ok) copied();
				};
				if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(copied, legacyCopy);
				else legacyCopy();
			});

			sync(true);
			setTimeout(() => sync(false), 200);
			setTimeout(() => sync(false), 800);
			const timer = setInterval(() => {
				if (!document.body.contains(el) || el.dataset.mfLogEnhanced !== '1') { clearInterval(timer); return; }
				sync(false);
			}, 700);
		}
		observeLuciContainers(c => scanSelector(c, '#syslog, #content_syslog textarea', enhanceLog));
	}

	/* 3. Status -> Routes: neighbor states & interface pills */
	if (page === 'admin-status-routes') {
		const STATE_TONES = {
			REACHABLE: 'tone-ok', STALE: 'tone-warn', DELAY: 'tone-warn', PROBE: 'tone-warn',
			FAILED: 'tone-danger', INCOMPLETE: 'tone-danger', PERMANENT: 'tone-info', NOARP: 'tone-info'
		};
		observeLuciContainers(c => scanSelector(c, '.table, table.table', table => {
			let headers = [];
			for (const row of table.querySelectorAll('.tr, tr')) {
				const cells = [...row.children].filter(el => el.tagName === 'TD' || el.tagName === 'TH' || el.classList?.contains('td') || el.classList?.contains('th'));
				if (!cells.length) continue;
				if (cells.some(el => el.tagName === 'TH' || el.classList?.contains('th'))) { headers = cells.map(el => el.textContent.trim()); continue; }
				cells.forEach((cell, i) => {
					if (cell.children.length) return;
					const text = String(cell.textContent || '').trim();
					if (!text) return;
					const tone = STATE_TONES[text.toUpperCase()];
					if (tone) { setPill(cell, text, tone, 'mfRoutePill'); return; }
					const label = cell.getAttribute('data-title') || headers[i] || '';
					if (/接口|interface|设备|device/i.test(label) && text !== '-' && /^[a-zA-Z0-9_.:-]{1,24}$/.test(text))
						setPill(cell, text, 'tone-muted', 'mfRoutePill');
				});
			}
		}));
	}

	/* 4. Status -> Realtime Connections: protocol pills */
	if (page === 'admin-status-realtime-connections') {
		const PROTO_TONES = { TCP: 'tone-info', UDP: 'tone-ok', ICMP: 'tone-warn', ICMPV6: 'tone-warn', IPV4: 'tone-muted', IPV6: 'tone-muted' };
		observeLuciContainers(c => scanSelector(c, '.table:not(.mf-rt-stats), #connections', table => {
			for (const cell of table.querySelectorAll('.td, td')) {
				if (cell.children.length) continue;
				const proto = String(cell.textContent || '').trim().toUpperCase();
				if (proto && PROTO_TONES[proto]) setPill(cell, proto, PROTO_TONES[proto], 'mfRealtimePill');
			}
		}));
	}

	/* 5. Action Button Label Polish (e.g. "配置..." / "配置…" -> "配置") */
	observeLuciContainers(c => scanSelector(c, '.cbi-section-actions button, .cbi-section-actions .cbi-button, .cbi-section-actions .btn', btn => {
		if (btn.children?.length) return;
		const m = String(btn.textContent || '').trim().match(/^(配置|Configure)(?:\.\.\.|…)$/);
		if (m) btn.textContent = m[1];
	}));
}
