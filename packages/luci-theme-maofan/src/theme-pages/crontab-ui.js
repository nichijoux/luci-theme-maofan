function mountThemeCrontabUI(observeLuciContainers) {
	/* System → Scheduled Tasks (Crontab): visual builder + task list + live-linted raw editor. */
	const rt = typeof window !== 'undefined' && window.__mfThemeRuntime;
	const page = rt?.resolvePage ? rt.resolvePage() : document.body?.getAttribute('data-page') || '';
	if (page !== 'admin-system-crontab') return;

	const engine = createCrontabEngine();
	const { FIELD_DEFS, WEEKDAY_NAMES } = engine;
	const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
	const SCHEDULE_MODES = [
		['minutes', '每 N 分钟'], ['hourly', '每小时'], ['daily', '每天定时'],
		['weekly', '每周定时'], ['monthly', '每月定时'], ['custom', '自定义 5 段']
	];
	const COMMAND_TEMPLATES = [
		['定时安全重启', 'sleep 70 && touch /etc/banner && reboot', '0 4 * * *'],
		['释放系统缓存', 'sync && echo 3 > /proc/sys/vm/drop_caches', '0 */6 * * *'],
		['重启网络服务', '/etc/init.d/network restart', '0 4 * * 1'],
		['重启防火墙', '/etc/init.d/firewall restart', '30 3 * * *'],
		['重载无线 Wi-Fi', 'wifi reload', '0 5 * * *']
	];
	const RAW_SNIPPETS = [
		['+ 每 10 分钟', '*/10 * * * * /path/to/script.sh'],
		['+ 每天 03:00', '0 3 * * * /path/to/script.sh'],
		['+ 凌晨安全重启', '0 4 * * * sleep 70 && touch /etc/banner && reboot']
	];
	const DOM_PROPS = { className: 1, type: 1, value: 1, checked: 1, disabled: 1, hidden: 1, title: 1, placeholder: 1, min: 1, max: 1 };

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

	const btn = (cls, text, click, extra) =>
		el('button', Object.assign({ type: 'button', className: cls }, click && { on: { click } }, extra), text);
	const normNl = v => String(v || '').replace(/\r\n/g, '\n');
	const clampInt = (v, min, max, fallback) => {
		const n = parseInt(v, 10);
		return Math.max(min, Math.min(max, isNaN(n) ? fallback : n));
	};
	const setActiveBtn = (node, on) => {
		node.classList.toggle('is-active', on);
		node.setAttribute('aria-pressed', on ? 'true' : 'false');
	};

	function mountOnRoot(root) {
		if (!root || root.nodeType !== 1 || root._mfCrontabMounted) return;
		const textarea = root.querySelector('textarea');
		if (!textarea?.parentNode) return;
		root._mfCrontabMounted = true;

		const readonly = !!textarea.disabled || textarea.hasAttribute('disabled');
		let baselineValue = normNl(textarea.value);
		let previewTimer = null;

		const state = {
			entries: [], errors: [], builderOpen: false, editingIndex: -1,
			scheduleMode: 'daily', everyMin: 10, everyHour: 1, hour: 3, minute: 0,
			dom: 1, weekdays: [1], customFields: ['0', '3', '*', '*', '*'],
			cmd: '', syntaxHelpOpen: false
		};

		/* Wrap native textarea in place so document.querySelector('textarea') stays exact */
		const shell = el('div', 'mf-cron-shell');
		textarea.parentNode.insertBefore(shell, textarea);

		const visualTabBtn = btn('mf-fw-chip is-active', '可视化管理', () => setMode('visual'),
			{ 'data-mode': 'visual', 'aria-pressed': 'true' });
		const rawTabBtn = btn('mf-fw-chip', '源码直编', () => setMode('raw'),
			{ 'data-mode': 'raw', 'aria-pressed': 'false' });
		const summaryPill = el('span', 'mf-pill mf-cron-summary');
		const dirtyPill = el('span', { className: 'mf-pill tone-warn mf-cron-dirty', hidden: true }, '待保存 · 请点底部「保存」');
		const addBtn = btn('mf-cron-primary-btn', '+ 新建任务', () => {
			if (state.builderOpen && state.editingIndex === -1) closeBuilder();
			else openBuilder(-1, '0 3 * * *', '');
		}, { disabled: readonly });

		const headerBar = el('div', 'mf-cron-bar', [
			el('div', { className: 'mf-fw-seg mf-cron-mode-seg', 'data-group': 'mode' }, [visualTabBtn, rawTabBtn]),
			el('div', 'mf-cron-bar-right', [summaryPill, dirtyPill, addBtn])
		]);

		/* Builder card */
		const builderTitle = el('span', 'mf-cron-card-title', '新建计划任务');
		const schedSeg = el('div', { className: 'mf-fw-seg mf-cron-sched-seg', on: { click: onSchedModeClick } },
			SCHEDULE_MODES.map(([id, label]) => {
				const on = id === state.scheduleMode;
				return btn(`mf-fw-chip${on ? ' is-active' : ''}`, label, null, { 'data-sched': id, 'aria-pressed': String(on) });
			}));
		const schedControls = el('div', 'mf-cron-sched-controls');
		const previewExpr = el('code', 'mf-cron-expr-code');
		const previewDesc = el('span', 'mf-cron-preview-desc');
		const previewNext = el('div', 'mf-cron-preview-next');
		const previewBox = el('div', 'mf-cron-preview', [
			el('div', 'mf-cron-preview-top', [previewExpr, previewDesc]), previewNext
		]);

		const builderError = el('div', { className: 'mf-cron-builder-error', hidden: true });
		const cmdInput = el('input', {
			type: 'text', className: 'mf-cron-cmd-input',
			placeholder: '例如：/sbin/reboot 或 /etc/init.d/network restart',
			'aria-label': '计划任务执行命令', autocomplete: 'off', spellcheck: 'false',
			on: { input: () => { state.cmd = cmdInput.value; builderError.hidden = true; } }
		});
		const tplRow = el('div', 'mf-cron-tpl-row', COMMAND_TEMPLATES.map(([label, cmd, preset]) =>
			btn('mf-cron-tpl-btn', label, () => {
				state.cmd = cmdInput.value = cmd;
				if (state.editingIndex < 0 && preset) applyPresetExpr(preset);
				updateBuilderPreview();
			}, { title: cmd })
		));

		const enableInput = el('input', { type: 'checkbox', checked: true });
		const submitBtn = btn('mf-cron-primary-btn', '添加到任务列表', submitBuilder);
		const builderCard = el('div', { className: 'mf-status-card mf-cron-builder', hidden: true }, [
			el('div', 'mf-cron-card-head', [builderTitle, btn('mf-fw-reset-btn', '收起', closeBuilder)]),
			el('div', 'mf-cron-builder-body', [
				el('div', 'mf-cron-field-group', [el('div', 'mf-cron-field-label', '1. 选择执行频率'), schedSeg, schedControls]),
				previewBox,
				el('div', 'mf-cron-field-group', [
					el('div', 'mf-cron-field-label', '2. 执行命令（可点击下方常用模板快速填入）'), cmdInput, tplRow
				]),
				builderError,
				el('div', 'mf-cron-builder-footer', [
					el('label', 'mf-cron-enable-check', [enableInput, el('span', null, '添加后立即启用')]),
					el('div', 'mf-cron-builder-btns', [btn('mf-fw-action-btn', '取消', closeBuilder), submitBtn])
				])
			])
		]);

		/* Task list & raw panes */
		const warnBanner = el('div', { className: 'mf-cron-warn-banner', hidden: true });
		const listMeta = el('span', 'mf-pill mf-fw-table-meta');
		const listBody = el('div', 'mf-cron-list-body');
		const visualPane = el('div', 'mf-cron-visual-pane', [
			builderCard, warnBanner,
			el('div', 'mf-status-card mf-cron-list-card', [
				el('div', 'mf-cron-card-head', [el('span', 'mf-cron-card-title', '计划任务列表'), listMeta]),
				listBody
			])
		]);

		const rawStatus = el('span', 'mf-pill tone-ok mf-cron-lint-pill', '语法正常');
		const syntaxHelp = el('div', { className: 'mf-cron-syntax-help', hidden: true },
			'格式：分钟(0-59) 小时(0-23) 日期(1-31) 月份(1-12) 星期(0-6，0为周日) 命令  |  通配符：* 每单位  */n 每隔n  a-b 范围  a,b 枚举  # 开头表示禁用/注释');
		const syntaxBtn = btn('mf-fw-reset-btn', '5 段语法速查', () => {
			state.syntaxHelpOpen = !state.syntaxHelpOpen;
			syntaxHelp.hidden = !state.syntaxHelpOpen;
			syntaxBtn.classList.toggle('is-active', state.syntaxHelpOpen);
		});
		const rawSnippets = el('div', 'mf-cron-raw-snippets', RAW_SNIPPETS.map(([label, line]) =>
			btn('mf-cron-tpl-btn', label, () => {
				const cur = normNl(textarea.value);
				textarea.value = `${cur}${cur && !cur.endsWith('\n') ? '\n' : ''}${line}\n`;
				syncFromTextarea();
				textarea.focus?.();
			}, { disabled: readonly })
		));
		const rawLintDetail = el('div', { className: 'mf-cron-lint-detail', hidden: true });
		textarea.classList.add('mf-cron-textarea');
		const rawPane = el('div', { className: 'mf-status-card mf-cron-raw-card', hidden: true }, [
			el('div', 'mf-cron-raw-toolbar', [el('div', 'mf-cron-raw-left', [rawStatus, syntaxBtn]), rawSnippets]),
			syntaxHelp, rawLintDetail, textarea
		]);

		[headerBar, visualPane, rawPane].forEach(n => shell.appendChild(n));

		function currentBuilderFields() {
			const mode = state.scheduleMode;
			if (mode === 'minutes') {
				const step = clampInt(state.everyMin, 1, 59, 1);
				return [step === 1 ? '*' : `*/${step}`, '*', '*', '*', '*'];
			}
			const m = String(clampInt(state.minute, 0, 59, 0));
			if (mode === 'hourly') {
				const hs = clampInt(state.everyHour, 1, 23, 1);
				return [m, hs === 1 ? '*' : `*/${hs}`, '*', '*', '*'];
			}
			const h = String(clampInt(state.hour, 0, 23, 0));
			if (mode === 'daily') return [m, h, '*', '*', '*'];
			if (mode === 'weekly') return [m, h, '*', '*', (state.weekdays.length ? state.weekdays : [1]).join(',')];
			if (mode === 'monthly') return [m, h, String(clampInt(state.dom, 1, 31, 1)), '*', '*'];
			return state.customFields.map(f => String(f || '').trim());
		}

		function applyPresetExpr(exprStr) {
			const parts = String(exprStr || '').trim().split(/\s+/);
			if (parts.length !== 5) return;
			const det = engine.detectBuilderState(parts);
			state.scheduleMode = det.mode;
			for (const k of ['everyMin', 'everyHour', 'hour', 'minute', 'dom'])
				if (det[k] != null) state[k] = det[k];
			if (det.weekdays) state.weekdays = det.weekdays.slice();
			state.customFields = parts.slice();
			renderScheduleControls();
			updateBuilderPreview();
		}

		function numField(label, key, min, max) {
			const inp = el('input', {
				type: 'number', min: String(min), max: String(max), value: String(state[key]),
				on: {
					input: () => {
						const n = parseInt(inp.value, 10);
						if (!isNaN(n)) { state[key] = Math.max(min, Math.min(max, n)); scheduleBuilderPreview(); }
					}
				}
			});
			return el('label', 'mf-cron-num-field', [el('span', null, label), inp]);
		}

		const timeFields = () => [numField('小时 (0-23)', 'hour', 0, 23), numField('分钟 (0-59)', 'minute', 0, 59)];

		function renderScheduleControls() {
			schedSeg.querySelectorAll('button.mf-fw-chip').forEach(b =>
				setActiveBtn(b, b.getAttribute('data-sched') === state.scheduleMode));
			schedControls.textContent = '';

			const mode = state.scheduleMode;
			let body;
			if (mode === 'minutes') {
				body = el('div', 'mf-cron-inline-row', [
					numField('间隔分钟 (1-59)', 'everyMin', 1, 59),
					...[1, 5, 10, 15, 30].map(p => btn(`mf-cron-mini-chip${state.everyMin === p ? ' is-active' : ''}`, `${p} 分钟`, () => {
						state.everyMin = p; renderScheduleControls(); updateBuilderPreview();
					}))
				]);
			} else if (mode === 'hourly') {
				body = el('div', 'mf-cron-inline-row', [
					numField('每 N 小时 (1-23)', 'everyHour', 1, 23), numField('第几分钟 (0-59)', 'minute', 0, 59)
				]);
			} else if (mode === 'daily') {
				body = el('div', 'mf-cron-inline-row', timeFields());
			} else if (mode === 'weekly') {
				body = el('div', 'mf-cron-weekly-wrap', [
					el('div', 'mf-cron-weekday-chips', WEEKDAY_ORDER.map(d => {
						const active = state.weekdays.includes(d);
						return btn(`mf-cron-mini-chip${active ? ' is-active' : ''}`, WEEKDAY_NAMES[d], () => {
							const idx = state.weekdays.indexOf(d);
							if (idx === -1) state.weekdays.push(d);
							else if (state.weekdays.length > 1) state.weekdays.splice(idx, 1);
							renderScheduleControls(); updateBuilderPreview();
						}, { 'aria-pressed': String(active) });
					})),
					el('div', 'mf-cron-inline-row', timeFields())
				]);
			} else if (mode === 'monthly') {
				body = el('div', 'mf-cron-inline-row', [numField('每月几号 (1-31)', 'dom', 1, 31), ...timeFields()]);
			} else {
				body = el('div', 'mf-cron-custom-grid', FIELD_DEFS.map((def, idx) => {
					const inp = el('input', {
						type: 'text', className: 'mf-cron-custom-input', value: state.customFields[idx] || '*',
						'data-field': def.key, autocomplete: 'off', spellcheck: 'false',
						on: { input: () => { state.customFields[idx] = inp.value.trim(); scheduleBuilderPreview(); } }
					});
					return el('label', 'mf-cron-custom-cell', [el('span', null, `${def.label} (${def.hint})`), inp]);
				}));
			}
			schedControls.appendChild(body);
		}

		function scheduleBuilderPreview() {
			clearTimeout(previewTimer);
			previewTimer = setTimeout(updateBuilderPreview, 150);
		}

		function updateBuilderPreview() {
			clearTimeout(previewTimer);
			previewTimer = null;
			const fields = currentBuilderFields();
			const valid = !!engine.parseCronExpression(fields);
			previewExpr.textContent = fields.join(' ');
			previewBox.classList.toggle('is-invalid', !valid);
			if (valid) {
				previewDesc.textContent = engine.describeCron(fields);
				const nexts = engine.computeNextRuns(fields, 3);
				previewNext.textContent = nexts.length ? `预计最近执行：${nexts.join('  ·  ')}` : '未来一年内无匹配执行时间';
			} else {
				previewDesc.textContent = '表达式有误，请检查各字段取值范围';
				previewNext.textContent = '';
			}
		}

		function openBuilder(entryIdx, presetExpr, presetCmd) {
			const isEdit = entryIdx >= 0, entry = isEdit ? state.entries[entryIdx] : null;
			if (isEdit && entry?.kind !== 'task') return;
			state.builderOpen = true;
			state.editingIndex = entryIdx;
			state.cmd = isEdit ? entry.cmd : (presetCmd || '');
			cmdInput.value = state.cmd;
			enableInput.checked = isEdit ? entry.enabled : true;
			builderTitle.textContent = isEdit ? '编辑计划任务' : '新建计划任务';
			submitBtn.textContent = isEdit ? '更新任务' : '添加到任务列表';
			builderError.hidden = true;
			applyPresetExpr(isEdit ? entry.expr : (presetExpr || '0 3 * * *'));
			builderCard.hidden = false;
			if (!isEdit) cmdInput.focus?.();
		}

		function closeBuilder() {
			clearTimeout(previewTimer);
			previewTimer = null;
			state.builderOpen = false;
			state.editingIndex = -1;
			builderCard.hidden = true;
			builderError.hidden = true;
		}

		function onSchedModeClick(ev) {
			const nextMode = ev.target?.closest?.('button.mf-fw-chip')?.getAttribute('data-sched');
			if (!nextMode || nextMode === state.scheduleMode) return;
			const prevFields = currentBuilderFields();
			state.scheduleMode = nextMode;
			if (nextMode === 'custom') state.customFields = prevFields;
			renderScheduleControls();
			updateBuilderPreview();
		}

		function submitBuilder() {
			const fields = currentBuilderFields();
			if (!engine.parseCronExpression(fields)) {
				builderError.textContent = '定时表达式格式无效，请检查各字段取值范围。';
				builderError.hidden = false;
				return;
			}
			const cmd = String(cmdInput.value || '').trim();
			if (!cmd) {
				builderError.textContent = '请输入需要执行的命令，或点击下方常用模板快速填入。';
				builderError.hidden = false;
				return;
			}
			const entry = { kind: 'task', enabled: !!enableInput.checked, fields, expr: fields.join(' '), cmd, raw: '' };
			if (state.editingIndex >= 0 && state.editingIndex < state.entries.length)
				state.entries[state.editingIndex] = entry;
			else
				state.entries.push(entry);
			closeBuilder();
			commitEntriesToTextarea();
		}

		const updateDirtyIndicator = () => { dirtyPill.hidden = normNl(textarea.value) === baselineValue; };
		const commitEntriesToTextarea = () => { textarea.value = engine.serializeEntries(state.entries); syncFromTextarea(); };

		function renderTaskList() {
			listBody.textContent = '';
			const taskIndices = [];
			let enabledCount = 0;
			state.entries.forEach((e, i) => {
				if (e.kind === 'task') { taskIndices.push(i); if (e.enabled) enabledCount++; }
			});

			const sumText = `共 ${taskIndices.length} 项 · ${enabledCount} 启用`;
			summaryPill.textContent = sumText;
			listMeta.textContent = sumText;

			warnBanner.hidden = !state.errors.length;
			if (state.errors.length) {
				warnBanner.textContent = `检测到 ${state.errors.length} 行自定义或格式异常配置（第 ${state.errors.map(e => e.line).join('、')} 行），已安全保留，可切换到「源码直编」查看。`;
			}

			if (!taskIndices.length) {
				listBody.appendChild(el('div', 'mf-cron-empty', [
					el('p', null, '当前还没有配置计划任务，可点击上方「+ 新建任务」或从下方快捷引导开始：'),
					el('div', 'mf-cron-tpl-row', COMMAND_TEMPLATES.slice(0, 3).map(([label, cmd, preset]) =>
						btn('mf-cron-tpl-btn', `+ ${label}`, () => openBuilder(-1, preset, cmd), { disabled: readonly })
					))
				]));
				return;
			}

			taskIndices.forEach(entryIdx => {
				const item = state.entries[entryIdx];
				const toggleInput = el('input', {
					type: 'checkbox', checked: item.enabled, disabled: readonly,
					'aria-label': item.enabled ? '禁用任务' : '启用任务',
					on: { change: () => { item.enabled = !!toggleInput.checked; commitEntriesToTextarea(); } }
				});
				listBody.appendChild(el('div', {
					className: `mf-cron-item${item.enabled ? '' : ' is-disabled'}`, 'data-cron-index': String(entryIdx)
				}, [
					el('label', { className: 'mf-cron-switch', title: item.enabled ? '点击暂停该任务' : '点击启用该任务' }, [
						toggleInput, el('span', 'mf-cron-switch-track')
					]),
					el('div', 'mf-cron-item-main', [
						el('div', 'mf-cron-item-meta', [
							el('code', 'mf-cron-expr-pill', item.expr),
							el('span', 'mf-cron-human', engine.describeCron(item.fields)),
							!item.enabled && el('span', 'mf-pill tone-muted mf-cron-paused-pill', '已暂停')
						]),
						el('div', 'mf-cron-item-cmd', item.cmd)
					]),
					el('div', 'mf-cron-item-actions', [
						btn('mf-cron-item-btn', '编辑', () => openBuilder(entryIdx), { disabled: readonly }),
						btn('mf-cron-item-btn', '复制', () => {
							state.entries.splice(entryIdx + 1, 0, { ...item, fields: item.fields.slice(), raw: '' });
							commitEntriesToTextarea();
						}, { disabled: readonly }),
						btn('mf-cron-item-btn is-danger', '删除', () => {
							state.entries.splice(entryIdx, 1);
							if (state.editingIndex === entryIdx) closeBuilder();
							else if (state.editingIndex > entryIdx) state.editingIndex--;
							commitEntriesToTextarea();
						}, { disabled: readonly })
					])
				]));
			});
		}

		function renderRawLint() {
			const n = state.errors.length;
			rawStatus.className = `mf-pill ${n ? 'tone-danger' : 'tone-ok'} mf-cron-lint-pill`;
			rawStatus.textContent = n ? `${n} 行语法异常` : '语法正常';
			rawLintDetail.hidden = !n;
			if (n) rawLintDetail.textContent = `需要检查的行：${state.errors.map(e => `第 ${e.line} 行 (${e.text.slice(0, 32)})`).join('；')}`;
		}

		function syncFromTextarea() {
			const parsed = engine.parseCrontabText(textarea.value);
			state.entries = parsed.entries;
			state.errors = parsed.errors;
			renderTaskList();
			renderRawLint();
			updateDirtyIndicator();
		}

		function setMode(mode) {
			const isVisual = mode === 'visual';
			visualPane.hidden = !isVisual;
			rawPane.hidden = isVisual;
			addBtn.hidden = !isVisual;
			setActiveBtn(visualTabBtn, isVisual);
			setActiveBtn(rawTabBtn, !isVisual);
		}

		textarea.addEventListener('input', syncFromTextarea);

		/* Native handler catches write failures, so track actual crontab writes instead. */
		const luci = typeof window !== 'undefined' && window.L;
		if (luci && typeof luci.require === 'function') {
			luci.require('fs').then(fs => {
				const originalWrite = fs.write;
				let saveSeq = 0, okSeq = 0;
				fs.write = function(path, value) {
					if (path !== '/etc/crontabs/root') return originalWrite.apply(this, arguments);
					const submitted = normNl(value), seq = ++saveSeq;
					return originalWrite.apply(this, arguments).then(result => {
						if (seq > okSeq) {
							okSeq = seq;
							baselineValue = submitted;
							updateDirtyIndicator();
							setTimeout(syncFromTextarea, 0);
						}
						return result;
					});
				};
			}, () => {});
		}

		syncFromTextarea();
		setMode('visual');
	}

	let mounted = false, unsubscribe;
	function tryMount() {
		if (mounted) return;
		const root = document.querySelector('#view') || document.body;
		mountOnRoot(root);
		mounted = !!root._mfCrontabMounted;
		if (mounted && unsubscribe) unsubscribe();
	}
	unsubscribe = observeLuciContainers(tryMount);
	if (mounted && unsubscribe) unsubscribe();
}

if (typeof window !== 'undefined' && typeof window.__mfThemeRuntime?.registerPage === 'function')
	window.__mfThemeRuntime.registerPage('crontab', mountThemeCrontabUI);
