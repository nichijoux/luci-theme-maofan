/* Enhance native actions in place. Keep the original text node, click handlers,
 * button order and form values. Inputs remain text-only controls. */
function mountThemeActions(observe) {
	var page = document.body.dataset.page || '';
	if (/^admin-(dashboard|status-connections_graph)/.test(page))
		return;

	var paths = {
		apply: 'M4 12l5 5L20 6',
		save: 'M4 3h13l4 4v14H3V3h1M7 3v6h9V3M7 21v-8h10v8',
		reset: 'M3 4v6h6M3 10a9 9 0 1 1 2 8',
		restart: 'M12 2v9M6 5a9 9 0 1 0 12 0',
		reload: 'M20 4v6h-6M4 20v-6h6M4 10a8 8 0 0 1 14-4l2 4M4 14l2 4a8 8 0 0 0 14-4',
		force: 'M6 6l12 12M6 18 18 6',
		stop: 'M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
		start: 'M6 4l14 8-14 8Z',
		edit: 'M15 5l4 4M4 20l4.5-1 12-12a2 2 0 0 0 0-3l-.5-.5a2 2 0 0 0-3 0l-12 12L4 20Z',
		remove: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
		add: 'M5 12h14M12 5v14',
		copy: 'M9 9h11v12H9zM5 16H3V3h12v2',
		scan: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
		install: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
		upload: THEME_ICON_PATHS.upload
	};
	var names = {
		apply: ['保存并应用', '保存并生效', 'save & apply', 'save and apply'],
		save: ['保存', 'save'], reset: ['重置', '复位', 'reset', '撤销'],
		start: ['启动', '启用', 'start', 'enable'], stop: ['停止', '禁用', '终止', 'stop', 'disable'],
		force: ['强制终止', '强制停止', 'kill'], restart: ['重启', '重新启动', 'restart'], reload: ['刷新', '重载', '更新列表', 'reload', 'refresh'],
		edit: ['编辑', '配置', '修改', 'edit', 'configure'], remove: ['删除', '移除', 'delete', 'remove'],
		add: ['添加', '新增', '添加新接口', '新建任务', '添加任务', 'add', 'add new interface'],
		copy: ['复制', 'copy', 'clone'], scan: ['扫描', 'scan'],
		install: ['安装', '下载', '生成备份', 'install', 'download'],
		upload: ['上传备份', '上传软件包', 'upload package']
	};
	var roles = new Map();
	Object.keys(names).forEach(function(name) {
		names[name].forEach(function(label) { roles.set(label, name); });
	});
	var selector = '.cbi-section-actions :is(button, a.btn, input[type="button"], input[type="submit"]), ' +
		'.cbi-page-actions :is(button, .btn, .cbi-button), .cbi-section-create :is(button, .btn, .cbi-button), ' +
		'.mf-cron-item-btn, .mf-cron-primary-btn, .cbi-button-add, .cbi-value-field > .cbi-button, ' +
		'.controls .control-group > button, .td[data-mf-btn-tile] .cbi-button, #packages .btn';

	function mark(button) {
		if (button.matches('.drag-handle, .mf-drag-handle, .cbi-dropdown, .mf-form-jump, .mf-select-trigger') ||
			button.closest('.cbi-dynlist, .cbi-dropdown, .mf-dashboard') || button.querySelector('img, svg:not(.mf-action-icon)'))
			return;
		var input = button.tagName === 'INPUT';
		var label = normalizeText(input ? button.value : button.textContent).replace(/(?:…|\.{3})$/, '').toLowerCase();
		if (!label || label.length > 45)
			return;
		var action = roles.get(label) || 'plain';
		var icon = button.querySelector('.mf-action-icon');
		if (button.dataset.mfAction === action && (icon || input || action === 'plain'))
			return;
		if (icon) icon.remove();
		button.dataset.mfAction = action;
		if (!input && paths[action]) {
			button.appendChild(createSvgIcon(paths[action], {
				viewBox: '0 0 24 24', width: 14, height: 14, 'aria-hidden': 'true',
				'class': 'mf-action-icon', focusable: 'false'
			}));
		}
	}

	observe(function(root) {
		if (!root || root.nodeType !== 1 || !root.closest('#maincontent, #modal_overlay') ||
			root.closest('.mf-action-icon, .mf-page-skel, .mf-select-menu, .mf-rt-overlay'))
			return;
		if (root.matches(selector)) mark(root);
		else root.querySelectorAll(selector).forEach(mark);
	});
}
