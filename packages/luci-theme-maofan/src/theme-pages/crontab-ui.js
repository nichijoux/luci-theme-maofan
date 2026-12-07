function mountThemeCrontabUI(observeLuciContainers) {
	/* ============================================================================
	 * System → Scheduled Tasks (Crontab)
	 * Visual guided builder + task list + enhanced raw editor with live syntax check
	 * Preserves the single native <textarea> for LuCI handleSave() compatibility.
	 * Page gated: zero work on every other page.
	 * ============================================================================ */
	var runtime = typeof window !== 'undefined' && window.__mfThemeRuntime;
	function applyTip(el, text, pos) {
		if (!el) return;
		if (runtime && typeof runtime.setTooltip === 'function') {
			runtime.setTooltip(el, text, pos);
			return;
		}
		if (typeof window !== 'undefined' && window.maofanTooltip && typeof window.maofanTooltip.set === 'function') {
			window.maofanTooltip.set(el, text, pos);
			return;
		}
		if (text) {
			el.setAttribute('data-mf-tooltip', text);
			if (pos) el.setAttribute('data-mf-tooltip-pos', pos);
		} else {
			el.removeAttribute('data-mf-tooltip');
		}
		el.removeAttribute('title');
	}
	var page = runtime && runtime.resolvePage ? runtime.resolvePage() : (document.body && document.body.getAttribute('data-page')) || '';
	if (page !== 'admin-system-crontab')
		return;

	var engine = createCrontabEngine();
	var FIELD_DEFS = engine.FIELD_DEFS;
	var WEEKDAY_NAMES = engine.WEEKDAY_NAMES;
	var parseCronExpression = engine.parseCronExpression;
	var describeCron = engine.describeCron;
	var computeNextRuns = engine.computeNextRuns;
	var parseCrontabText = engine.parseCrontabText;
	var serializeEntries = engine.serializeEntries;
	var detectBuilderState = engine.detectBuilderState;

	var SCHEDULE_MODES = [
		{ id: 'minutes', label: '每 N 分钟' },
		{ id: 'hourly', label: '每小时' },
		{ id: 'daily', label: '每天定时' },
		{ id: 'weekly', label: '每周定时' },
		{ id: 'monthly', label: '每月定时' },
		{ id: 'custom', label: '自定义 5 段' }
	];

	var COMMAND_TEMPLATES = [
		{ label: '定时安全重启', cmd: 'sleep 70 && touch /etc/banner && reboot', preset: '0 4 * * *' },
		{ label: '释放系统缓存', cmd: 'sync && echo 3 > /proc/sys/vm/drop_caches', preset: '0 */6 * * *' },
		{ label: '重启网络服务', cmd: '/etc/init.d/network restart', preset: '0 4 * * 1' },
		{ label: '重启防火墙', cmd: '/etc/init.d/firewall restart', preset: '30 3 * * *' },
		{ label: '重载无线 Wi-Fi', cmd: 'wifi reload', preset: '0 5 * * *' }
	];

	var RAW_SNIPPETS = [
		{ label: '+ 每 10 分钟', line: '*/10 * * * * /path/to/script.sh' },
		{ label: '+ 每天 03:00', line: '0 3 * * * /path/to/script.sh' },
		{ label: '+ 凌晨安全重启', line: '0 4 * * * sleep 70 && touch /etc/banner && reboot' }
	];

	function mountOnRoot(root) {
		if (!root || root.nodeType !== 1 || root._mfCrontabMounted)
			return;
		var textarea = root.querySelector('textarea');
		if (!textarea || !textarea.parentNode)
			return;
		root._mfCrontabMounted = true;

		var readonly = !!textarea.disabled || textarea.hasAttribute('disabled');
		var baselineValue = String(textarea.value || '').replace(/\r\n/g, '\n');

		var state = {
			entries: [],
			errors: [],
			builderOpen: false,
			editingIndex: -1,
			scheduleMode: 'daily',
			everyMin: 10,
			everyHour: 1,
			hour: 3,
			minute: 0,
			dom: 1,
			weekdays: [1],
			customFields: ['0', '3', '*', '*', '*'],
			cmd: '',
			syntaxHelpOpen: false
		};

		/* Wrap native textarea in place so document.querySelector('textarea') stays exact */
		var hostParent = textarea.parentNode;
		var shell = document.createElement('div');
		shell.className = 'mf-cron-shell';
		hostParent.insertBefore(shell, textarea);

		/* Header bar: mode switcher + summary + dirty badge + Add button */
		var headerBar = document.createElement('div');
		headerBar.className = 'mf-cron-bar';

		var modeSeg = document.createElement('div');
		modeSeg.className = 'mf-fw-seg mf-cron-mode-seg';
		modeSeg.setAttribute('data-group', 'mode');

		var visualTabBtn = document.createElement('button');
		visualTabBtn.type = 'button';
		visualTabBtn.className = 'mf-fw-chip is-active';
		visualTabBtn.setAttribute('data-mode', 'visual');
		visualTabBtn.setAttribute('aria-pressed', 'true');
		visualTabBtn.textContent = '可视化管理';

		var rawTabBtn = document.createElement('button');
		rawTabBtn.type = 'button';
		rawTabBtn.className = 'mf-fw-chip';
		rawTabBtn.setAttribute('data-mode', 'raw');
		rawTabBtn.setAttribute('aria-pressed', 'false');
		rawTabBtn.textContent = '源码直编';

		modeSeg.appendChild(visualTabBtn);
		modeSeg.appendChild(rawTabBtn);

		var barRight = document.createElement('div');
		barRight.className = 'mf-cron-bar-right';

		var summaryPill = document.createElement('span');
		summaryPill.className = 'mf-pill mf-cron-summary';

		var dirtyPill = document.createElement('span');
		dirtyPill.className = 'mf-pill tone-warn mf-cron-dirty';
		dirtyPill.textContent = '待保存 · 请点底部「保存」';
		dirtyPill.hidden = true;

		var addBtn = document.createElement('button');
		addBtn.type = 'button';
		addBtn.className = 'mf-cron-primary-btn';
		addBtn.textContent = '+ 新建任务';
		if (readonly)
			addBtn.disabled = true;

		barRight.appendChild(summaryPill);
		barRight.appendChild(dirtyPill);
		barRight.appendChild(addBtn);

		headerBar.appendChild(modeSeg);
		headerBar.appendChild(barRight);

		/* Visual workspace pane */
		var visualPane = document.createElement('div');
		visualPane.className = 'mf-cron-visual-pane';

		/* Builder card */
		var builderCard = document.createElement('div');
		builderCard.className = 'mf-status-card mf-cron-builder';
		builderCard.hidden = true;

		var builderHead = document.createElement('div');
		builderHead.className = 'mf-cron-card-head';
		var builderTitle = document.createElement('span');
		builderTitle.className = 'mf-cron-card-title';
		builderTitle.textContent = '新建计划任务';
		var builderClose = document.createElement('button');
		builderClose.type = 'button';
		builderClose.className = 'mf-fw-reset-btn';
		builderClose.textContent = '收起';
		builderHead.appendChild(builderTitle);
		builderHead.appendChild(builderClose);

		var builderBody = document.createElement('div');
		builderBody.className = 'mf-cron-builder-body';

		/* Schedule mode selector */
		var schedSection = document.createElement('div');
		schedSection.className = 'mf-cron-field-group';
		var schedLabel = document.createElement('div');
		schedLabel.className = 'mf-cron-field-label';
		schedLabel.textContent = '1. 选择执行频率';
		var schedSeg = document.createElement('div');
		schedSeg.className = 'mf-fw-seg mf-cron-sched-seg';
		SCHEDULE_MODES.forEach(function(m) {
			var b = document.createElement('button');
			b.type = 'button';
			b.className = 'mf-fw-chip' + (m.id === state.scheduleMode ? ' is-active' : '');
			b.setAttribute('data-sched', m.id);
			b.setAttribute('aria-pressed', m.id === state.scheduleMode ? 'true' : 'false');
			b.textContent = m.label;
			schedSeg.appendChild(b);
		});
		var schedControls = document.createElement('div');
		schedControls.className = 'mf-cron-sched-controls';
		schedSection.appendChild(schedLabel);
		schedSection.appendChild(schedSeg);
		schedSection.appendChild(schedControls);

		/* Live preview banner */
		var previewBox = document.createElement('div');
		previewBox.className = 'mf-cron-preview';
		var previewExpr = document.createElement('code');
		previewExpr.className = 'mf-cron-expr-code';
		var previewDesc = document.createElement('span');
		previewDesc.className = 'mf-cron-preview-desc';
		var previewNext = document.createElement('div');
		previewNext.className = 'mf-cron-preview-next';
		var previewTop = document.createElement('div');
		previewTop.className = 'mf-cron-preview-top';
		previewTop.appendChild(previewExpr);
		previewTop.appendChild(previewDesc);
		previewBox.appendChild(previewTop);
		previewBox.appendChild(previewNext);

		/* Command input & templates */
		var cmdSection = document.createElement('div');
		cmdSection.className = 'mf-cron-field-group';
		var cmdLabel = document.createElement('div');
		cmdLabel.className = 'mf-cron-field-label';
		cmdLabel.textContent = '2. 执行命令（可点击下方常用模板快速填入）';

		var cmdInput = document.createElement('input');
		cmdInput.type = 'text';
		cmdInput.className = 'mf-cron-cmd-input';
		cmdInput.placeholder = '例如：/sbin/reboot 或 /etc/init.d/network restart';
		cmdInput.setAttribute('aria-label', '计划任务执行命令');
		cmdInput.setAttribute('autocomplete', 'off');
		cmdInput.setAttribute('spellcheck', 'false');

		var tplRow = document.createElement('div');
		tplRow.className = 'mf-cron-tpl-row';
		COMMAND_TEMPLATES.forEach(function(tpl) {
			var tb = document.createElement('button');
			tb.type = 'button';
			tb.className = 'mf-cron-tpl-btn';
			tb.textContent = tpl.label;
			applyTip(tb, tpl.cmd, 'top');
			tb.addEventListener('click', function() {
				state.cmd = tpl.cmd;
				cmdInput.value = tpl.cmd;
				if (state.editingIndex < 0 && tpl.preset) {
					applyPresetExpr(tpl.preset);
				}
				updateBuilderPreview();
			});
			tplRow.appendChild(tb);
		});

		cmdSection.appendChild(cmdLabel);
		cmdSection.appendChild(cmdInput);
		cmdSection.appendChild(tplRow);

		/* Builder error & footer actions */
		var builderError = document.createElement('div');
		builderError.className = 'mf-cron-builder-error';
		builderError.hidden = true;

		var builderFooter = document.createElement('div');
		builderFooter.className = 'mf-cron-builder-footer';

		var enableLabel = document.createElement('label');
		enableLabel.className = 'mf-cron-enable-check';
		var enableInput = document.createElement('input');
		enableInput.type = 'checkbox';
		enableInput.checked = true;
		var enableText = document.createElement('span');
		enableText.textContent = '添加后立即启用';
		enableLabel.appendChild(enableInput);
		enableLabel.appendChild(enableText);

		var footerBtns = document.createElement('div');
		footerBtns.className = 'mf-cron-builder-btns';
		var cancelBtn = document.createElement('button');
		cancelBtn.type = 'button';
		cancelBtn.className = 'mf-fw-action-btn';
		cancelBtn.textContent = '取消';
		var submitBtn = document.createElement('button');
		submitBtn.type = 'button';
		submitBtn.className = 'mf-cron-primary-btn';
		submitBtn.textContent = '添加到任务列表';
		footerBtns.appendChild(cancelBtn);
		footerBtns.appendChild(submitBtn);

		builderFooter.appendChild(enableLabel);
		builderFooter.appendChild(footerBtns);

		builderBody.appendChild(schedSection);
		builderBody.appendChild(previewBox);
		builderBody.appendChild(cmdSection);
		builderBody.appendChild(builderError);
		builderBody.appendChild(builderFooter);

		builderCard.appendChild(builderHead);
		builderCard.appendChild(builderBody);

		/* Task list card */
		var listCard = document.createElement('div');
		listCard.className = 'mf-status-card mf-cron-list-card';

		var listHead = document.createElement('div');
		listHead.className = 'mf-cron-card-head';
		var listTitle = document.createElement('span');
		listTitle.className = 'mf-cron-card-title';
		listTitle.textContent = '计划任务列表';
		var listMeta = document.createElement('span');
		listMeta.className = 'mf-pill mf-fw-table-meta';
		listHead.appendChild(listTitle);
		listHead.appendChild(listMeta);

		var listBody = document.createElement('div');
		listBody.className = 'mf-cron-list-body';

		listCard.appendChild(listHead);
		listCard.appendChild(listBody);

		/* Raw invalid-lines warning inside visual mode */
		var warnBanner = document.createElement('div');
		warnBanner.className = 'mf-cron-warn-banner';
		warnBanner.hidden = true;

		visualPane.appendChild(builderCard);
		visualPane.appendChild(warnBanner);
		visualPane.appendChild(listCard);

		/* Raw editor pane (wraps the native textarea cleanly) */
		var rawPane = document.createElement('div');
		rawPane.className = 'mf-status-card mf-cron-raw-card';
		rawPane.hidden = true;

		var rawToolbar = document.createElement('div');
		rawToolbar.className = 'mf-cron-raw-toolbar';

		var rawLeft = document.createElement('div');
		rawLeft.className = 'mf-cron-raw-left';
		var rawStatus = document.createElement('span');
		rawStatus.className = 'mf-pill tone-ok mf-cron-lint-pill';
		rawStatus.textContent = '语法正常';
		var syntaxBtn = document.createElement('button');
		syntaxBtn.type = 'button';
		syntaxBtn.className = 'mf-fw-reset-btn';
		syntaxBtn.textContent = '5 段语法速查';
		rawLeft.appendChild(rawStatus);
		rawLeft.appendChild(syntaxBtn);

		var rawSnippets = document.createElement('div');
		rawSnippets.className = 'mf-cron-raw-snippets';
		RAW_SNIPPETS.forEach(function(sn) {
			var sb = document.createElement('button');
			sb.type = 'button';
			sb.className = 'mf-cron-tpl-btn';
			sb.textContent = sn.label;
			if (readonly)
				sb.disabled = true;
			sb.addEventListener('click', function() {
				var cur = String(textarea.value || '').replace(/\r\n/g, '\n');
				var prefix = cur && !cur.endsWith('\n') ? '\n' : '';
				textarea.value = cur + prefix + sn.line + '\n';
				syncFromTextarea();
				if (textarea.focus)
					textarea.focus();
			});
			rawSnippets.appendChild(sb);
		});

		rawToolbar.appendChild(rawLeft);
		rawToolbar.appendChild(rawSnippets);

		var syntaxHelp = document.createElement('div');
		syntaxHelp.className = 'mf-cron-syntax-help';
		syntaxHelp.hidden = true;
		syntaxHelp.textContent = '格式：分钟(0-59) 小时(0-23) 日期(1-31) 月份(1-12) 星期(0-6，0为周日) 命令  |  通配符：* 每单位  */n 每隔n  a-b 范围  a,b 枚举  # 开头表示禁用/注释';

		var rawLintDetail = document.createElement('div');
		rawLintDetail.className = 'mf-cron-lint-detail';
		rawLintDetail.hidden = true;

		textarea.classList.add('mf-cron-textarea');
		rawPane.appendChild(rawToolbar);
		rawPane.appendChild(syntaxHelp);
		rawPane.appendChild(rawLintDetail);
		rawPane.appendChild(textarea);

		shell.appendChild(headerBar);
		shell.appendChild(visualPane);
		shell.appendChild(rawPane);

		function currentBuilderFields() {
			if (state.scheduleMode === 'minutes') {
				var step = Math.max(1, Math.min(59, parseInt(state.everyMin, 10) || 1));
				return [step === 1 ? '*' : ('*/' + step), '*', '*', '*', '*'];
			}
			if (state.scheduleMode === 'hourly') {
				var hm = Math.max(0, Math.min(59, parseInt(state.minute, 10) || 0));
				var hs = Math.max(1, Math.min(23, parseInt(state.everyHour, 10) || 1));
				return [String(hm), hs === 1 ? '*' : ('*/' + hs), '*', '*', '*'];
			}
			if (state.scheduleMode === 'daily') {
				var dh = Math.max(0, Math.min(23, parseInt(state.hour, 10) || 0));
				var dm = Math.max(0, Math.min(59, parseInt(state.minute, 10) || 0));
				return [String(dm), String(dh), '*', '*', '*'];
			}
			if (state.scheduleMode === 'weekly') {
				var wh = Math.max(0, Math.min(23, parseInt(state.hour, 10) || 0));
				var wm = Math.max(0, Math.min(59, parseInt(state.minute, 10) || 0));
				var wDays = state.weekdays.length ? state.weekdays.slice() : [1];
				return [String(wm), String(wh), '*', '*', wDays.join(',')];
			}
			if (state.scheduleMode === 'monthly') {
				var md = Math.max(1, Math.min(31, parseInt(state.dom, 10) || 1));
				var mh = Math.max(0, Math.min(23, parseInt(state.hour, 10) || 0));
				var mm = Math.max(0, Math.min(59, parseInt(state.minute, 10) || 0));
				return [String(mm), String(mh), String(md), '*', '*'];
			}
			return state.customFields.map(function(f) { return String(f || '').trim(); });
		}

		function applyPresetExpr(exprStr) {
			var parts = String(exprStr || '').trim().split(/\s+/);
			if (parts.length !== 5)
				return;
			var det = detectBuilderState(parts);
			state.scheduleMode = det.mode;
			if (det.everyMin != null) state.everyMin = det.everyMin;
			if (det.everyHour != null) state.everyHour = det.everyHour;
			if (det.hour != null) state.hour = det.hour;
			if (det.minute != null) state.minute = det.minute;
			if (det.dom != null) state.dom = det.dom;
			if (det.weekdays) state.weekdays = det.weekdays.slice();
			state.customFields = parts.slice();
			renderScheduleControls();
			updateBuilderPreview();
		}

		function makeNumInput(label, val, min, max, onChange) {
			var wrap = document.createElement('label');
			wrap.className = 'mf-cron-num-field';
			var sp = document.createElement('span');
			sp.textContent = label;
			var inp = document.createElement('input');
			inp.type = 'number';
			inp.min = String(min);
			inp.max = String(max);
			inp.value = String(val);
			inp.addEventListener('input', function() {
				var n = parseInt(inp.value, 10);
				if (!isNaN(n)) {
					onChange(Math.max(min, Math.min(max, n)));
					scheduleBuilderPreview();
				}
			});
			wrap.appendChild(sp);
			wrap.appendChild(inp);
			return wrap;
		}

		function renderScheduleControls() {
			var sBtns = schedSeg.querySelectorAll('button.mf-fw-chip');
			for (var i = 0; i < sBtns.length; i++) {
				var on = sBtns[i].getAttribute('data-sched') === state.scheduleMode;
				sBtns[i].classList.toggle('is-active', on);
				sBtns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
			}

			while (schedControls.firstChild)
				schedControls.removeChild(schedControls.firstChild);

			if (state.scheduleMode === 'minutes') {
				var minRow = document.createElement('div');
				minRow.className = 'mf-cron-inline-row';
				minRow.appendChild(makeNumInput('间隔分钟 (1-59)', state.everyMin, 1, 59, function(v) { state.everyMin = v; }));
				[1, 5, 10, 15, 30].forEach(function(preset) {
					var pb = document.createElement('button');
					pb.type = 'button';
					pb.className = 'mf-cron-mini-chip' + (state.everyMin === preset ? ' is-active' : '');
					pb.textContent = preset + ' 分钟';
					pb.addEventListener('click', function() {
						state.everyMin = preset;
						renderScheduleControls();
						updateBuilderPreview();
					});
					minRow.appendChild(pb);
				});
				schedControls.appendChild(minRow);
			} else if (state.scheduleMode === 'hourly') {
				var hrRow = document.createElement('div');
				hrRow.className = 'mf-cron-inline-row';
				hrRow.appendChild(makeNumInput('每 N 小时 (1-23)', state.everyHour, 1, 23, function(v) { state.everyHour = v; }));
				hrRow.appendChild(makeNumInput('第几分钟 (0-59)', state.minute, 0, 59, function(v) { state.minute = v; }));
				schedControls.appendChild(hrRow);
			} else if (state.scheduleMode === 'daily') {
				var dayRow = document.createElement('div');
				dayRow.className = 'mf-cron-inline-row';
				dayRow.appendChild(makeNumInput('小时 (0-23)', state.hour, 0, 23, function(v) { state.hour = v; }));
				dayRow.appendChild(makeNumInput('分钟 (0-59)', state.minute, 0, 59, function(v) { state.minute = v; }));
				schedControls.appendChild(dayRow);
			} else if (state.scheduleMode === 'weekly') {
				var wkWrap = document.createElement('div');
				wkWrap.className = 'mf-cron-weekly-wrap';
				var dayChips = document.createElement('div');
				dayChips.className = 'mf-cron-weekday-chips';
				[1, 2, 3, 4, 5, 6, 0].forEach(function(d) {
					var active = state.weekdays.indexOf(d) !== -1;
					var db = document.createElement('button');
					db.type = 'button';
					db.className = 'mf-cron-mini-chip' + (active ? ' is-active' : '');
					db.setAttribute('aria-pressed', active ? 'true' : 'false');
					db.textContent = WEEKDAY_NAMES[d];
					db.addEventListener('click', function() {
						var idx = state.weekdays.indexOf(d);
						if (idx === -1)
							state.weekdays.push(d);
						else if (state.weekdays.length > 1)
							state.weekdays.splice(idx, 1);
						renderScheduleControls();
						updateBuilderPreview();
					});
					dayChips.appendChild(db);
				});
				var timeRow = document.createElement('div');
				timeRow.className = 'mf-cron-inline-row';
				timeRow.appendChild(makeNumInput('小时 (0-23)', state.hour, 0, 23, function(v) { state.hour = v; }));
				timeRow.appendChild(makeNumInput('分钟 (0-59)', state.minute, 0, 59, function(v) { state.minute = v; }));
				wkWrap.appendChild(dayChips);
				wkWrap.appendChild(timeRow);
				schedControls.appendChild(wkWrap);
			} else if (state.scheduleMode === 'monthly') {
				var monRow = document.createElement('div');
				monRow.className = 'mf-cron-inline-row';
				monRow.appendChild(makeNumInput('每月几号 (1-31)', state.dom, 1, 31, function(v) { state.dom = v; }));
				monRow.appendChild(makeNumInput('小时 (0-23)', state.hour, 0, 23, function(v) { state.hour = v; }));
				monRow.appendChild(makeNumInput('分钟 (0-59)', state.minute, 0, 59, function(v) { state.minute = v; }));
				schedControls.appendChild(monRow);
			} else {
				var grid = document.createElement('div');
				grid.className = 'mf-cron-custom-grid';
				FIELD_DEFS.forEach(function(def, idx) {
					var cell = document.createElement('label');
					cell.className = 'mf-cron-custom-cell';
					var lbl = document.createElement('span');
					lbl.textContent = def.label + ' (' + def.hint + ')';
					var inp = document.createElement('input');
					inp.type = 'text';
					inp.className = 'mf-cron-custom-input';
					inp.value = state.customFields[idx] || '*';
					inp.setAttribute('data-field', def.key);
					inp.setAttribute('autocomplete', 'off');
					inp.setAttribute('spellcheck', 'false');
					inp.addEventListener('input', function() {
						state.customFields[idx] = inp.value.trim();
						scheduleBuilderPreview();
					});
					cell.appendChild(lbl);
					cell.appendChild(inp);
					grid.appendChild(cell);
				});
				schedControls.appendChild(grid);
			}
		}

		var previewTimer = null;

		function scheduleBuilderPreview() {
			clearTimeout(previewTimer);
			previewTimer = setTimeout(updateBuilderPreview, 150);
		}

		function updateBuilderPreview() {
			clearTimeout(previewTimer);
			previewTimer = null;
			var fields = currentBuilderFields();
			var expr = fields.join(' ');
			var valid = !!parseCronExpression(fields);
			previewExpr.textContent = expr;
			previewBox.classList.toggle('is-invalid', !valid);
			if (valid) {
				previewDesc.textContent = describeCron(fields);
				var nexts = computeNextRuns(fields, 3);
				previewNext.textContent = nexts.length
					? ('预计最近执行：' + nexts.join('  ·  '))
					: '未来一年内无匹配执行时间';
			} else {
				previewDesc.textContent = '表达式有误，请检查各字段取值范围';
				previewNext.textContent = '';
			}
		}

		function openBuilderForNew(presetExpr, presetCmd) {
			state.builderOpen = true;
			state.editingIndex = -1;
			state.cmd = presetCmd || '';
			cmdInput.value = state.cmd;
			enableInput.checked = true;
			builderTitle.textContent = '新建计划任务';
			submitBtn.textContent = '添加到任务列表';
			builderError.hidden = true;
			applyPresetExpr(presetExpr || '0 3 * * *');
			builderCard.hidden = false;
			if (cmdInput.focus)
				cmdInput.focus();
		}

		function openBuilderForEdit(entryIdx) {
			var entry = state.entries[entryIdx];
			if (!entry || entry.kind !== 'task')
				return;
			state.builderOpen = true;
			state.editingIndex = entryIdx;
			state.cmd = entry.cmd;
			cmdInput.value = entry.cmd;
			enableInput.checked = entry.enabled;
			builderTitle.textContent = '编辑计划任务';
			submitBtn.textContent = '更新任务';
			builderError.hidden = true;
			applyPresetExpr(entry.expr);
			builderCard.hidden = false;
		}

		function closeBuilder() {
			clearTimeout(previewTimer);
			previewTimer = null;
			state.builderOpen = false;
			state.editingIndex = -1;
			builderCard.hidden = true;
			builderError.hidden = true;
		}

		function updateDirtyIndicator() {
			var cur = String(textarea.value || '').replace(/\r\n/g, '\n');
			dirtyPill.hidden = (cur === baselineValue);
		}

		function commitEntriesToTextarea() {
			textarea.value = serializeEntries(state.entries);
			syncFromTextarea();
		}

		function renderTaskList() {
			while (listBody.firstChild)
				listBody.removeChild(listBody.firstChild);

			var taskIndices = [];
			var enabledCount = 0;
			for (var i = 0; i < state.entries.length; i++) {
				if (state.entries[i].kind === 'task') {
					taskIndices.push(i);
					if (state.entries[i].enabled)
						enabledCount++;
				}
			}

			var sumText = '共 ' + taskIndices.length + ' 项 · ' + enabledCount + ' 启用';
			summaryPill.textContent = sumText;
			listMeta.textContent = sumText;

			if (state.errors.length) {
				warnBanner.hidden = false;
				warnBanner.textContent = '检测到 ' + state.errors.length + ' 行自定义或格式异常配置（第 '
					+ state.errors.map(function(e) { return e.line; }).join('、')
					+ ' 行），已安全保留，可切换到「源码直编」查看。';
			} else {
				warnBanner.hidden = true;
			}

			if (!taskIndices.length) {
				var empty = document.createElement('div');
				empty.className = 'mf-cron-empty';
				var emptyText = document.createElement('p');
				emptyText.textContent = '当前还没有配置计划任务，可点击上方「+ 新建任务」或从下方快捷引导开始：';
				var guideRow = document.createElement('div');
				guideRow.className = 'mf-cron-tpl-row';
				COMMAND_TEMPLATES.slice(0, 3).forEach(function(tpl) {
					var gb = document.createElement('button');
					gb.type = 'button';
					gb.className = 'mf-cron-tpl-btn';
					gb.textContent = '+ ' + tpl.label;
					if (readonly)
						gb.disabled = true;
					gb.addEventListener('click', function() {
						openBuilderForNew(tpl.preset, tpl.cmd);
					});
					guideRow.appendChild(gb);
				});
				empty.appendChild(emptyText);
				empty.appendChild(guideRow);
				listBody.appendChild(empty);
				return;
			}

			taskIndices.forEach(function(entryIdx) {
				var item = state.entries[entryIdx];
				var row = document.createElement('div');
				row.className = 'mf-cron-item' + (item.enabled ? '' : ' is-disabled');
				row.setAttribute('data-cron-index', String(entryIdx));

				/* Enable/disable switch */
				var toggleWrap = document.createElement('label');
				toggleWrap.className = 'mf-cron-switch';
				applyTip(toggleWrap, item.enabled ? '点击暂停该任务' : '点击启用该任务', 'top');
				var toggleInput = document.createElement('input');
				toggleInput.type = 'checkbox';
				toggleInput.checked = item.enabled;
				toggleInput.setAttribute('aria-label', item.enabled ? '禁用任务' : '启用任务');
				if (readonly)
					toggleInput.disabled = true;
				var toggleTrack = document.createElement('span');
				toggleTrack.className = 'mf-cron-switch-track';
				toggleWrap.appendChild(toggleInput);
				toggleWrap.appendChild(toggleTrack);

				toggleInput.addEventListener('change', function() {
					item.enabled = !!toggleInput.checked;
					commitEntriesToTextarea();
				});

				/* Content */
				var main = document.createElement('div');
				main.className = 'mf-cron-item-main';

				var metaLine = document.createElement('div');
				metaLine.className = 'mf-cron-item-meta';

				var exprPill = document.createElement('code');
				exprPill.className = 'mf-cron-expr-pill';
				exprPill.textContent = item.expr;

				var human = document.createElement('span');
				human.className = 'mf-cron-human';
				human.textContent = describeCron(item.fields);

				metaLine.appendChild(exprPill);
				metaLine.appendChild(human);

				if (!item.enabled) {
					var paused = document.createElement('span');
					paused.className = 'mf-pill tone-muted mf-cron-paused-pill';
					paused.textContent = '已暂停';
					metaLine.appendChild(paused);
				}

				var cmdLine = document.createElement('div');
				cmdLine.className = 'mf-cron-item-cmd';
				cmdLine.textContent = item.cmd;

				main.appendChild(metaLine);
				main.appendChild(cmdLine);

				/* Actions */
				var acts = document.createElement('div');
				acts.className = 'mf-cron-item-actions';

				var editBtn = document.createElement('button');
				editBtn.type = 'button';
				editBtn.className = 'mf-cron-item-btn';
				editBtn.textContent = '编辑';
				if (readonly)
					editBtn.disabled = true;
				editBtn.addEventListener('click', function() {
					openBuilderForEdit(entryIdx);
				});

				var dupBtn = document.createElement('button');
				dupBtn.type = 'button';
				dupBtn.className = 'mf-cron-item-btn';
				dupBtn.textContent = '复制';
				if (readonly)
					dupBtn.disabled = true;
				dupBtn.addEventListener('click', function() {
					state.entries.splice(entryIdx + 1, 0, {
						kind: 'task',
						enabled: item.enabled,
						fields: item.fields.slice(),
						expr: item.expr,
						cmd: item.cmd,
						raw: ''
					});
					commitEntriesToTextarea();
				});

				var delBtn = document.createElement('button');
				delBtn.type = 'button';
				delBtn.className = 'mf-cron-item-btn is-danger';
				delBtn.textContent = '删除';
				if (readonly)
					delBtn.disabled = true;
				delBtn.addEventListener('click', function() {
					state.entries.splice(entryIdx, 1);
					if (state.editingIndex === entryIdx)
						closeBuilder();
					else if (state.editingIndex > entryIdx)
						state.editingIndex--;
					commitEntriesToTextarea();
				});

				acts.appendChild(editBtn);
				acts.appendChild(dupBtn);
				acts.appendChild(delBtn);

				row.appendChild(toggleWrap);
				row.appendChild(main);
				row.appendChild(acts);
				listBody.appendChild(row);
			});
		}

		function renderRawLint() {
			if (!state.errors.length) {
				rawStatus.className = 'mf-pill tone-ok mf-cron-lint-pill';
				rawStatus.textContent = '语法正常';
				rawLintDetail.hidden = true;
			} else {
				rawStatus.className = 'mf-pill tone-danger mf-cron-lint-pill';
				rawStatus.textContent = state.errors.length + ' 行语法异常';
				rawLintDetail.hidden = false;
				rawLintDetail.textContent = '需要检查的行：' + state.errors.map(function(e) {
					return '第 ' + e.line + ' 行 (' + e.text.slice(0, 32) + ')';
				}).join('；');
			}
		}

		function syncFromTextarea() {
			var parsed = parseCrontabText(textarea.value);
			state.entries = parsed.entries;
			state.errors = parsed.errors;
			renderTaskList();
			renderRawLint();
			updateDirtyIndicator();
		}

		function setMode(mode) {
			var isVisual = mode === 'visual';
			visualPane.hidden = !isVisual;
			rawPane.hidden = isVisual;
			addBtn.hidden = !isVisual;
			visualTabBtn.classList.toggle('is-active', isVisual);
			visualTabBtn.setAttribute('aria-pressed', isVisual ? 'true' : 'false');
			rawTabBtn.classList.toggle('is-active', !isVisual);
			rawTabBtn.setAttribute('aria-pressed', isVisual ? 'false' : 'true');
		}

		visualTabBtn.addEventListener('click', function() { setMode('visual'); });
		rawTabBtn.addEventListener('click', function() { setMode('raw'); });
		addBtn.addEventListener('click', function() {
			if (state.builderOpen && state.editingIndex === -1)
				closeBuilder();
			else
				openBuilderForNew('0 3 * * *', '');
		});
		builderClose.addEventListener('click', closeBuilder);
		cancelBtn.addEventListener('click', closeBuilder);

		schedSeg.addEventListener('click', function(ev) {
			var btn = ev.target && ev.target.closest ? ev.target.closest('button.mf-fw-chip') : null;
			if (!btn)
				return;
			var nextMode = btn.getAttribute('data-sched');
			if (!nextMode || nextMode === state.scheduleMode)
				return;
			var prevFields = currentBuilderFields();
			state.scheduleMode = nextMode;
			if (nextMode === 'custom')
				state.customFields = prevFields.slice();
			renderScheduleControls();
			updateBuilderPreview();
		});

		cmdInput.addEventListener('input', function() {
			state.cmd = cmdInput.value;
			builderError.hidden = true;
		});

		submitBtn.addEventListener('click', function() {
			var fields = currentBuilderFields();
			if (!parseCronExpression(fields)) {
				builderError.textContent = '定时表达式格式无效，请检查各字段取值范围。';
				builderError.hidden = false;
				return;
			}
			var cmd = String(cmdInput.value || '').trim();
			if (!cmd) {
				builderError.textContent = '请输入需要执行的命令，或点击下方常用模板快速填入。';
				builderError.hidden = false;
				return;
			}
			var entry = {
				kind: 'task',
				enabled: !!enableInput.checked,
				fields: fields,
				expr: fields.join(' '),
				cmd: cmd,
				raw: ''
			};
			if (state.editingIndex >= 0 && state.editingIndex < state.entries.length)
				state.entries[state.editingIndex] = entry;
			else
				state.entries.push(entry);

			closeBuilder();
			commitEntriesToTextarea();
		});

		syntaxBtn.addEventListener('click', function() {
			state.syntaxHelpOpen = !state.syntaxHelpOpen;
			syntaxHelp.hidden = !state.syntaxHelpOpen;
			syntaxBtn.classList.toggle('is-active', state.syntaxHelpOpen);
		});

		textarea.addEventListener('input', syncFromTextarea);

		/* The native handler catches write failures, so its resolved promise
		 * is not proof of a save. Track the actual crontab write instead. */
		var luci = typeof window !== 'undefined' && window.L;
		if (luci && typeof luci.require === 'function') {
			luci.require('fs').then(function(fs) {
				var originalWrite = fs.write;
				var saveSequence = 0;
				var successfulSave = 0;
				fs.write = function(path, value) {
					if (path !== '/etc/crontabs/root')
						return originalWrite.apply(this, arguments);
					var submitted = String(value || '').replace(/\r\n/g, '\n');
					var sequence = ++saveSequence;
					return originalWrite.apply(this, arguments).then(function(result) {
						if (sequence > successfulSave) {
							successfulSave = sequence;
							baselineValue = submitted;
							updateDirtyIndicator();
							// The native save continuation normalizes the textarea.
							setTimeout(syncFromTextarea, 0);
						}
						return result;
					});
				};
			}, function() { /* Keep the original baseline if fs is unavailable. */ });
		}

		syncFromTextarea();
		setMode('visual');
	}

	var mounted = false;
	var unsubscribe;
	function tryMount() {
		if (mounted)
			return;
		// Shared notifications can be the textarea itself or a small affected
		// subtree. Always resolve the page root before attempting the mount.
		var root = document.querySelector('#view') || document.body;
		mountOnRoot(root);
		mounted = !!root._mfCrontabMounted;
		if (mounted && unsubscribe)
			unsubscribe();
	}
	unsubscribe = observeLuciContainers(tryMount);
	// The initial scan may run synchronously before unsubscribe is assigned.
	if (mounted && unsubscribe)
		unsubscribe();
}

if (typeof window !== 'undefined' && window.__mfThemeRuntime && typeof window.__mfThemeRuntime.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('crontab', mountThemeCrontabUI);
