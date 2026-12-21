/* Keyboard-first, intent-driven global Command Palette (Ctrl/Cmd+K) for all LuCI pages. */
function mountThemeCommandPalette(options) {
	options = options || {};
	if (window.mfCommandPalette)
		return window.mfCommandPalette;

	var RECENT_KEY = 'maofan.cmd.recent.v1';
	var providers = new Map();
	var dialog = null;
	var input = null;
	var listEl = null;
	var statusEl = null;
	var items = [];
	var activeIdx = 0;
	var isOpen = false;
	var previousFocus = null;
	var isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');

	// Intent synonyms map common user goals to LuCI paths and Chinese/English terms
	var INTENT_ALIASES = [
		{ test: /dashboard|overview|maofan/i, kw: '主页 仪表盘 首页 概览 网速 流量 终端 home dashboard' },
		{ test: /wireless|wifi/i, kw: '无线 wifi ssid 密码 信道 频段 5g 2.4g wireless' },
		{ test: /network\/network|interfaces/i, kw: '接口 wan lan pppoe 拨号 网关 ip ipv6 network interface' },
		{ test: /dhcp|dns/i, kw: '静态 ip dhcp dns 租约 主机名 分配 static lease' },
		{ test: /firewall|iptables|nftables/i, kw: '防火墙 端口转发 nat 规则 放行 拦截 firewall port forward' },
		{ test: /connections_graph|realtime/i, kw: '实时 连接 关系图 流量 图表 监控 realtime graph' },
		{ test: /routes/i, kw: '路由表 arp 邻居 网关 转发 routes' },
		{ test: /processes/i, kw: '进程 cpu 内存 杀进程 任务管理器 processes top' },
		{ test: /syslog|dmesg|logs/i, kw: '日志 报错 排查 系统日志 内核日志 log syslog' },
		{ test: /crontab/i, kw: '计划任务 定时 自动重启 cron schedule' },
		{ test: /opkg|package/i, kw: '软件包 插件 安装 ipk 上传 opkg software' },
		{ test: /system\/admin(?:[/?#]|$)|passwd|password/i, kw: '密码 管理权 ssh 权限 password root' },
		{ test: /flash|backup|upgrade/i, kw: '固件 升级 备份 恢复出厂 刷机 backup upgrade flash' },
		{ test: /reboot/i, kw: '重启 复位 reboot restart' },
		{ test: /diagnostics/i, kw: '诊断 ping traceroute nslookup 测速 网络排查 diagnostics' },
		{ test: /system\/system/i, kw: '主机名 时区 语言 主题 系统设置 hostname timezone' }
	];

	function isTypingTarget(node) {
		if (!node || node.nodeType !== 1)
			return false;
		var tag = node.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT')
			return true;
		return !!node.isContentEditable;
	}

	function readRecent() {
		try {
			var raw = sessionStorage.getItem(RECENT_KEY);
			var parsed = raw ? JSON.parse(raw) : [];
			return Array.isArray(parsed) ? parsed : [];
		} catch (e) {
			return [];
		}
	}

	function recordRecent(id) {
		if (!id)
			return;
		try {
			var list = readRecent().filter(function(x) { return x !== id; });
			list.unshift(id);
			sessionStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
		} catch (e) {}
	}

	function aliasesFor(text, href) {
		var combined = String(text || '') + ' ' + String(href || '');
		var extra = [];
		INTENT_ALIASES.forEach(function(rule) {
			if (rule.test.test(combined))
				extra.push(rule.kw);
		});
		return extra.join(' ');
	}

	function collectNavCommands() {
		var nav = document.getElementById('topmenu');
		if (!nav)
			return [];
		function navigate(link) {
			if (link.origin === window.location.origin && window.mfSkeleton && window.mfSkeleton.previewNavigation)
				window.mfSkeleton.previewNavigation(link.pathname);
			window.location.href = link.href;
		}
		var results = [];
		var seen = {};
		var topLis = Array.from(nav.children).filter(function(n) { return n.tagName === 'LI'; });
		topLis.forEach(function(li) {
			var topLink = Array.from(li.children).find(function(n) { return n.tagName === 'A'; });
			var subList = Array.from(li.children).find(function(n) { return n.tagName === 'UL'; });
			var parentTitle = topLink ? normalizeText(topLink.textContent.replace(/›/g, '')) : '';
			if (subList) {
				Array.from(subList.querySelectorAll('a[href]')).forEach(function(a) {
					var href = a.getAttribute('href') || '';
					if (!href || href === '#' || seen[href])
						return;
					seen[href] = true;
					var title = normalizeText(a.textContent);
					if (!title)
						return;
					results.push({
						id: 'nav:' + href,
						group: '页面导航',
						title: title,
						keywords: parentTitle + ' ' + title + ' ' + href + ' ' + aliasesFor(parentTitle + ' ' + title, href),
						badge: parentTitle,
						run: function() { navigate(a); }
					});
				});
			} else if (topLink) {
				var href = topLink.getAttribute('href') || '';
				if (!href || href === '#' || seen[href])
					return;
				seen[href] = true;
				results.push({
					id: 'nav:' + href,
					group: '页面导航',
					title: parentTitle,
					keywords: parentTitle + ' ' + href + ' ' + aliasesFor(parentTitle, href),
					badge: '页面',
					run: function() { navigate(topLink); }
				});
			}
		});
		return results;
	}

	function collectThemeCommands() {
		var list = [];
		var modes = [
			{ mode: 'light', title: '浅色模式', kw: '浅色 亮色 日间 白天 light theme appearance 外观' },
			{ mode: 'dark', title: '深色模式', kw: '深色 暗黑 夜间 护眼 dark theme appearance 外观' },
			{ mode: 'auto', title: '跟随系统', kw: '跟随系统 自动 外观 auto system theme' }
		];
		modes.forEach(function(item) {
			list.push({
				id: 'theme:mode:' + item.mode,
				group: '快捷操作',
				title: item.title,
				keywords: item.title + ' ' + item.kw,
				badge: '外观',
				run: function() {
					if (window.maofanAppearance && typeof window.maofanAppearance.setMode === 'function') {
						window.maofanAppearance.setMode(item.mode);
					} else {
						var btn = document.querySelector('.mf-mode-btn[data-mode="' + item.mode + '"]');
						if (btn)
							btn.click();
					}
					if (window.mfToast)
						window.mfToast.show({ message: item.title, tone: 'ok', duration: 2400 });
				}
			});
		});

		var collapseBtn = document.getElementById('mf-sidebar-toggle');
		if (collapseBtn && window.innerWidth > 800 && document.documentElement.getAttribute('data-nav') !== 'top') {
			var collapsed = document.documentElement.getAttribute('data-sidebar') === 'collapsed';
			list.push({
				id: 'theme:sidebar',
				group: '快捷操作',
				title: collapsed ? '展开侧边栏' : '折叠侧边栏',
				keywords: '折叠 展开 侧边栏 导航 sidebar collapse expand',
				badge: '布局',
				run: function() { collapseBtn.click(); }
			});
		}

		var settingsBtn = document.getElementById('mf-settings-trigger');
		if (settingsBtn) {
			list.push({
				id: 'theme:settings',
				group: '快捷操作',
				title: '主题与仪表盘设置',
				keywords: '设置 偏好 外观 导航 品牌 壁纸 oui settings preferences',
				badge: '设置',
				run: function() { settingsBtn.click(); }
			});
		}

		var guideBtn = document.getElementById('mf-guide-trigger');
		if (guideBtn && !guideBtn.disabled) {
			list.push({
				id: 'theme:guide',
				group: '帮助与信息',
				title: '使用引导',
				keywords: '引导 帮助 教程 怎么用 help guide tour',
				badge: '帮助',
				run: function() { guideBtn.click(); }
			});
		}

		var changelogBtn = document.getElementById('mf-changelog-trigger');
		if (changelogBtn) {
			list.push({
				id: 'theme:changelog',
				group: '帮助与信息',
				title: '版本与更新日志',
				keywords: '版本 更新日志 检查更新 changelog release update',
				badge: '版本',
				run: function() { changelogBtn.click(); }
			});
		}
		return list;
	}

	function collectAllCommands() {
		var all = [];
		providers.forEach(function(fn) {
			try {
				var provided = fn() || [];
				if (Array.isArray(provided))
					all = all.concat(provided);
			} catch (e) {}
		});
		return all.concat(collectThemeCommands(), collectNavCommands());
	}

	function scoreCommand(cmd, tokens, recentOrder) {
		var title = String(cmd.title || '').toLowerCase();
		var sub = String(cmd.subtitle || '').toLowerCase();
		var kw = String(cmd.keywords || '').toLowerCase();
		var group = String(cmd.group || '').toLowerCase();
		var full = title + ' ' + sub + ' ' + kw + ' ' + group;
		var basePriority = Number(cmd.priority) || 0;

		if (!tokens.length) {
			var recentRank = recentOrder.indexOf(cmd.id);
			return (recentRank !== -1 ? (500 - recentRank * 20) : 0) + basePriority;
		}
		// Match quality outranks a dashboard action's default position.
		var score = Math.min(15, basePriority / 10);
		for (var i = 0; i < tokens.length; i++) {
			var tk = tokens[i];
			if (title === tk) score += 220;
			else if (title.indexOf(tk) === 0) score += 160;
			else if (title.indexOf(tk) !== -1) score += 110;
			else if (sub.indexOf(tk) !== -1) score += 70;
			else if (full.indexOf(tk) !== -1) score += 45;
			else return -1;
		}
		return score;
	}

	function ensureDialog() {
		if (dialog && dialog.isConnected)
			return dialog;

		dialog = document.createElement('dialog');
		dialog.id = 'mf-cmd-dialog';
		dialog.className = 'mf-cmd-dialog';
		dialog.setAttribute('aria-label', '搜索');

		var head = document.createElement('div');
		head.className = 'mf-cmd-head';

		var ico = createSvgIcon(THEME_ICON_PATHS.search, {
			viewBox: '0 0 16 16', width: '16', height: '16', fill: 'none',
			stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round',
			'stroke-linejoin': 'round', 'aria-hidden': 'true', 'class': 'mf-cmd-search-ico'
		});

		input = document.createElement('input');
		input.type = 'search';
		input.className = 'mf-cmd-input';
		input.setAttribute('role', 'combobox');
		input.setAttribute('aria-controls', 'mf-cmd-results');
		input.setAttribute('aria-autocomplete', 'list');
		input.setAttribute('aria-expanded', 'true');
		input.setAttribute('aria-label', '搜索指令、页面或设备');
		input.setAttribute('autocomplete', 'off');
		input.setAttribute('spellcheck', 'false');

		var closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'mf-cmd-close';
		closeBtn.setAttribute('aria-label', '关闭搜索');
		closeBtn.textContent = '取消';
		closeBtn.addEventListener('click', close);

		head.appendChild(ico);
		head.appendChild(input);
		head.appendChild(closeBtn);

		listEl = document.createElement('div');
		listEl.className = 'mf-cmd-list';
		listEl.id = 'mf-cmd-results';
		listEl.setAttribute('role', 'listbox');
		listEl.setAttribute('aria-label', '匹配指令');

		var foot = document.createElement('div');
		foot.className = 'mf-cmd-foot';
		statusEl = document.createElement('span');
		statusEl.className = 'mf-cmd-status';
		statusEl.setAttribute('role', 'status');
		var hints = document.createElement('span');
		hints.className = 'mf-cmd-hints';
		hints.innerHTML = '<kbd>↑↓</kbd> 选择 <kbd>↵</kbd> 执行 <kbd>Esc</kbd> 关闭';
		foot.appendChild(statusEl);
		foot.appendChild(hints);

		dialog.appendChild(head);
		dialog.appendChild(listEl);
		dialog.appendChild(foot);

		input.addEventListener('input', function() {
			renderList(input.value);
		});

		dialog.addEventListener('keydown', function(ev) {
			if (ev.isComposing || ev.keyCode === 229)
				return;
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopPropagation();
				close();
				return;
			}
			if (ev.target !== input)
				return;
			if (ev.key === 'ArrowDown') {
				ev.preventDefault();
				move(1);
			} else if (ev.key === 'ArrowUp') {
				ev.preventDefault();
				move(-1);
			} else if (ev.key === 'Home' && !input.value) {
				ev.preventDefault();
				setActive(0);
			} else if (ev.key === 'End' && !input.value) {
				ev.preventDefault();
				setActive(items.length - 1);
			} else if (ev.key === 'Enter') {
				ev.preventDefault();
				executeActive();
			}
		});

		dialog.addEventListener('click', function(ev) {
			if (ev.target === dialog)
				close();
		});

		dialog.addEventListener('close', function() {
			if (isOpen && !dialog.open)
				finishClose();
		});

		if (document.body)
			document.body.appendChild(dialog);
		return dialog;
	}

	function setActive(index, fromPointer) {
		if (!items.length) {
			activeIdx = -1;
			return;
		}
		activeIdx = (index + items.length) % items.length;
		var buttons = listEl.querySelectorAll('.mf-cmd-item');
		for (var i = 0; i < buttons.length; i++) {
			var on = i === activeIdx;
			buttons[i].classList.toggle('is-active', on);
			buttons[i].setAttribute('aria-selected', String(on));
			if (on) {
				input.setAttribute('aria-activedescendant', buttons[i].id);
				if (!fromPointer) buttons[i].scrollIntoView({ block: 'nearest' });
			}
		}
	}

	function move(delta) {
		if (!items.length)
			return;
		setActive(activeIdx + delta);
	}

	function executeItem(cmd) {
		if (!cmd || typeof cmd.run !== 'function')
			return;
		recordRecent(cmd.id);
		close();
		setTimeout(function() {
			cmd.run();
		}, 10);
	}

	function executeActive() {
		if (activeIdx >= 0 && activeIdx < items.length)
			executeItem(items[activeIdx]);
	}

	function renderList(query) {
		var q = String(query || '').trim().toLowerCase();
		var tokens = q ? q.split(/\s+/).filter(Boolean) : [];
		var recentOrder = readRecent();
		var all = collectAllCommands();

		var scored = [];
		all.forEach(function(cmd) {
			var s = scoreCommand(cmd, tokens, recentOrder);
			if (s >= 0)
				scored.push({ cmd: cmd, score: s });
		});

		scored.sort(function(a, b) {
			if (b.score !== a.score)
				return b.score - a.score;
			return String(a.cmd.title || '').localeCompare(String(b.cmd.title || ''));
		});

		// Search keeps relevance order. On open, show a single block per group.
		if (!tokens.length) {
			var groups = new Map();
			scored.forEach(function(entry) {
				var cmd = entry.cmd;
				var key = recentOrder.indexOf(cmd.id) !== -1 ? '最近使用' : cmd.group;
				if (!groups.has(key)) groups.set(key, []);
				var group = groups.get(key);
				if (key !== '设备' || group.length < 4) group.push(entry);
			});
			scored = [];
			groups.forEach(function(group) { scored = scored.concat(group); });
		}
		items = scored.slice(0, tokens.length ? 30 : 18).map(function(x) { return x.cmd; });
		listEl.textContent = '';
		listEl.scrollTop = 0;
		input.removeAttribute('aria-activedescendant');

		if (!items.length) {
			var empty = document.createElement('div');
			empty.className = 'mf-cmd-empty';
			var msg = document.createElement('p');
			msg.textContent = '无匹配结果';
			var resetBtn = document.createElement('button');
			resetBtn.type = 'button';
			resetBtn.className = 'mf-cmd-reset';
			resetBtn.textContent = '清空搜索';
			resetBtn.addEventListener('click', function() {
				input.value = '';
				renderList('');
				input.focus();
			});
			empty.appendChild(msg);
			empty.appendChild(resetBtn);
			listEl.appendChild(empty);
			statusEl.textContent = '0 项匹配';
			activeIdx = -1;
			return;
		}

		var lastGroup = '';
		var frag = document.createDocumentFragment();
		items.forEach(function(cmd, idx) {
			var grp = (!tokens.length && recentOrder.indexOf(cmd.id) !== -1) ? '最近使用' : (cmd.group || '操作');
			if (!tokens.length && grp !== lastGroup) {
				var gEl = document.createElement('div');
				gEl.className = 'mf-cmd-group';
				gEl.textContent = grp;
				frag.appendChild(gEl);
				lastGroup = grp;
			}
			var btn = document.createElement('button');
			btn.type = 'button';
			btn.id = 'mf-cmd-opt-' + idx;
			btn.tabIndex = -1;
			btn.className = 'mf-cmd-item' + (idx === 0 ? ' is-active' : '');
			btn.setAttribute('role', 'option');
			btn.setAttribute('aria-selected', String(idx === 0));

			var main = document.createElement('span');
			main.className = 'mf-cmd-item-main';
			var titleEl = document.createElement('span');
			titleEl.className = 'mf-cmd-item-title';
			titleEl.textContent = cmd.title || '';
			main.appendChild(titleEl);
			if (cmd.subtitle) {
				var subEl = document.createElement('span');
				subEl.className = 'mf-cmd-item-sub';
				subEl.textContent = cmd.subtitle;
				main.appendChild(subEl);
			}
			btn.appendChild(main);

			if (cmd.badge) {
				var badge = document.createElement('span');
				badge.className = 'mf-cmd-item-badge';
				badge.textContent = cmd.badge;
				btn.appendChild(badge);
			}

			btn.addEventListener('mousemove', function() { if (activeIdx !== idx) setActive(idx, true); });
			btn.addEventListener('click', function() { executeItem(cmd); });
			frag.appendChild(btn);
		});

		listEl.appendChild(frag);
		activeIdx = 0;
		input.setAttribute('aria-activedescendant', 'mf-cmd-opt-0');
		statusEl.textContent = tokens.length
			? (scored.length > items.length ? '显示前 ' + items.length + ' 项，共 ' + scored.length + ' 项' : scored.length + ' 项匹配')
			: '搜索页面和操作';
	}

	function open(initialQuery) {
		var dlg = ensureDialog();
		if (!dlg)
			return;
		var mobileMenu = document.getElementById('mf-mobile-menu');
		if (mobileMenu && mobileMenu.open && typeof mobileMenu.close === 'function')
			mobileMenu.close();
		if (window.mfSelect && typeof window.mfSelect.closeAll === 'function')
			window.mfSelect.closeAll();
		if (!isOpen) {
			previousFocus = document.activeElement;
			isOpen = true;
			if (window.mfScrollLock && typeof window.mfScrollLock.lock === 'function')
				window.mfScrollLock.lock();
		}
		input.placeholder = providers.has('dashboard') ? '搜索页面、操作或设备' : '搜索页面和操作';
		input.setAttribute('aria-label', input.placeholder);
		input.value = typeof initialQuery === 'string' ? initialQuery : '';
		renderList(input.value);
		if (typeof dlg.showModal === 'function') {
			if (!dlg.open)
				dlg.showModal();
		} else {
			dlg.setAttribute('open', '');
		}
		requestAnimationFrame(function() {
			input.focus({ preventScroll: true });
			input.select();
		});
	}

	function finishClose() {
		isOpen = false;
		if (window.mfScrollLock && typeof window.mfScrollLock.unlock === 'function')
			window.mfScrollLock.unlock();
		if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
			try { previousFocus.focus({ preventScroll: true }); } catch (e) {}
		}
		previousFocus = null;
	}

	function close() {
		if (!isOpen || !dialog)
			return;
		if (typeof dialog.close === 'function' && dialog.open)
			dialog.close();
		else
			dialog.removeAttribute('open');
		finishClose();
	}

	document.addEventListener('keydown', function(ev) {
		if (ev.isComposing || ev.keyCode === 229 || ev.defaultPrevented)
			return;
		var key = String(ev.key || '').toLowerCase();
		if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && key === 'k') {
			ev.preventDefault();
			if (isOpen) close(); else open('');
			return;
		}
		if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === '/' && !isTypingTarget(ev.target)) {
			// Let page-local search inputs handle '/' if they explicitly opt in
			var overlay = document.querySelector('dialog[open], .mf-overlay-backdrop.is-open, .mf-drawer-backdrop.is-open, body.modal-overlay-active #modal_overlay');
			var localSearch = Array.from((overlay || document).querySelectorAll('[data-mf-slash-search="1"]'))
				.find(function(field) { return !field.disabled && field.getClientRects().length; });
			if (localSearch) {
				ev.preventDefault();
				localSearch.focus();
				return;
			}
			if (!overlay) {
				ev.preventDefault();
				open('');
			}
		}
	});

	function bindTrigger(btn, pos) {
		if (!btn)
			return;
		var shortcut = isMac ? '⌘K' : 'Ctrl+K';
		var hint = btn.querySelector('kbd');
		if (hint) hint.textContent = shortcut;
		setTooltip(btn, '搜索页面和操作 (' + shortcut + ')', pos || 'top');
		btn.addEventListener('click', function() { open(''); });
	}

	bindTrigger(document.getElementById('mf-cmd-trigger'), 'top');
	bindTrigger(document.getElementById('mf-mobile-cmd'), 'bottom');

	var api = {
		open: open,
		close: close,
		isOpen: function() { return isOpen; },
		shortcutLabel: isMac ? '⌘K' : 'Ctrl+K',
		registerProvider: function(id, fn) {
			if (id && typeof fn === 'function')
				providers.set(String(id), fn);
			return function() { providers.delete(String(id)); };
		}
	};
	window.mfCommandPalette = api;
	return api;
}
