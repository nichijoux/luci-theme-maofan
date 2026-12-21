/* Enhance the native actions in place. LuCI retains ownership of validation and submission. */
function mountThemeFormNavigation(observe) {
	var main = document.getElementById('maincontent');
	if (!main || /^admin-(dashboard|status-connections_graph)/.test(document.body.dataset.page || ''))
		return;
	var tabs = 'ul.tabs, ul.cbi-tabmenu';
	var invalid = '.cbi-input-invalid, .mf-select.is-invalid .mf-select-trigger, [aria-invalid="true"]';

	function reveal(node, block) {
		var motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		node.scrollIntoView({ block: block, inline: 'nearest', behavior: motion ? 'smooth' : 'auto' });
	}

	function locateError(scope, tryTab) {
		var fields = scope.querySelectorAll(invalid);
		for (var i = 0; i < fields.length; i++) {
			var field = fields[i];
			if (field._mfSelectCtrl) field = field._mfSelectCtrl.trigger;
			if (field.disabled || !field.getClientRects().length || field.closest('[hidden], [inert], [data-tab-title]:not([data-tab-active="true"])'))
				continue;
			var control = field.matches('input, select, textarea, button, [tabindex]') ? field
				: field.querySelector('input:not([type="hidden"]), select, textarea, button, [tabindex]');
			if (control) control.focus({ preventScroll: true });
			reveal(field.closest('.cbi-value') || field, 'center');
			return;
		}
		var tab = scope.querySelector('.cbi-tab-disabled[data-errors]:not([data-errors="0"]) > a');
		if (tryTab && tab) {
			tab.click();
			requestAnimationFrame(function() { locateError(scope, false); });
		} else if (tab) {
			tab.focus();
		}
	}

	// The flag only positions the bar. LuCI owns the dirty state and validation.
	function markEditing(event) {
		var target = event.target;
		if (!target.closest('.cbi-value, .cbi-section, #modal_overlay .cbi-modal') ||
			target.matches('input[type="search"], .mf-select-search, [data-mf-slash-search]'))
			return;
		main.classList.add('mf-editing');
	}
	function trackEditing() {
		document.addEventListener('input', markEditing);
		document.addEventListener('change', markEditing);
		main.addEventListener('click', function(event) {
			if (event.target.closest('.cbi-button-reset, [type="reset"]'))
				main.classList.remove('mf-editing');
			else if (event.target.closest('.cbi-button-add, .cbi-button-remove, .mf-cron-item-btn, .mf-cron-builder-btns .mf-cron-primary-btn'))
				main.classList.add('mf-editing');
		});
	}

	var tracking = false;
	function enhanceActions(bar) {
		if (!bar.closest('#maincontent') || !bar.querySelector('.cbi-button-apply, .cbi-button-save') ||
				bar.querySelector('.mf-form-jump')) return;
		if (!tracking) {
			trackEditing();
			tracking = true;
		}
		var scope = bar.closest('form, #view') || main;
		scope.classList.add('mf-form-scope');
		bar.classList.add('mf-form-actions');
		var jump = document.createElement('button');
		jump.type = 'button';
		jump.className = 'mf-form-jump';
		jump.textContent = '定位错误';
		jump.addEventListener('click', function() { locateError(scope, true); });
		bar.appendChild(jump);
	}

	/* Collapse introductory help only. Warnings, controls and links stay in view. */
	var helpId = 0;
	function enhanceIntro(intro) {
		var title = intro.previousElementSibling;
		if (!title || title.tagName !== 'H2' || intro.hidden || intro.childElementCount ||
			intro.hasAttribute('data-mf-intro') || title.querySelector('.mf-intro-toggle'))
			return;
		var text = normalizeText(intro.textContent);
		if (!/^(?:在此|这里可以|您可以在|此页|此页面|此处|here you can|on this page|this page allows)/i.test(text)
			|| /警告|注意|重启|删除|重置|风险|断开|密码|重要|不可|务必|warning|caution|important|password|disconnect/i.test(text))
			return;
		intro.id = intro.id || 'mf-intro-' + (++helpId);
		intro.setAttribute('data-mf-intro', '1');
		intro.hidden = true;
		var toggle = document.createElement('button');
		toggle.type = 'button';
		toggle.className = 'mf-intro-toggle';
		toggle.setAttribute('aria-label', '页面说明');
		toggle.setAttribute('aria-expanded', 'false');
		toggle.setAttribute('aria-controls', intro.id);
		toggle.appendChild(createSvgIcon('M15 8a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM6 6a2 2 0 0 1 4 0c0 1.6-2 1.6-2 3M8 11.5h.01'));
		toggle.addEventListener('click', function() {
			intro.hidden = !intro.hidden;
			toggle.setAttribute('aria-expanded', String(!intro.hidden));
		});
		title.appendChild(toggle);
	}

	/* Typed sections and Lua CBI forms share this structure. Only annotate the
	 * direct parent of fields, leaving table rows and plugin widgets in place. */
	var usePanels = /^admin-(?:network-(?:dhcp|hosts|firewall|turboacc|socat|switch)|system-(?:system|admin|mounts|leds)|services|vpn|nas)(?:-|$)/.test(document.body.dataset.page);
	var panelSelector = '.cbi-section, .cbi-section-node, .cbi-tabcontainer, [data-tab]';
	function preparePanel(panel) {
		if (!panel || !panel.matches(panelSelector) || panel.matches('.cbi-tblsection, .mf-field-panel') ||
			!panel.querySelector(':scope > .cbi-value ~ .cbi-value'))
			return;
		panel.classList.add('mf-field-panel');
	}
	var packages = /^admin-system-(?:opkg|packages|package-manager)$/.test(document.body.dataset.page);
	var diagnostics = document.body.dataset.page === 'admin-network-diagnostics';
	var diagnosticId = 0;
	function nameDiagnostic(action) {
		var input = action.previousElementSibling;
		if (!input || !input.matches('input[type="text"]') || (input.labels && input.labels.length) ||
			input.hasAttribute('aria-labelledby') || input.hasAttribute('aria-label')) return;
		// Keep the accessible name in sync with the native IPv4/IPv6 selection.
		action.id = action.id || 'mf-diag-' + (++diagnosticId);
		input.setAttribute('aria-labelledby', action.id);
	}
	function prepareFields(root) {
		if (diagnostics) {
			if (root.matches('.diag-action')) nameDiagnostic(root);
			else root.querySelectorAll('.diag-action').forEach(nameDiagnostic);
		}
		if (packages && !root.closest('#packages')) {
			var filter = root.matches('input[name="filter"]') ? root : root.querySelector('.controls input[name="filter"]');
			if (filter) {
				setAttrIfChanged(filter, 'data-mf-slash-search', '1');
				if (!filter.hasAttribute('aria-label') && !(filter.labels && filter.labels.length))
					filter.setAttribute('aria-label', '筛选软件包');
			}
		}
		if (!usePanels || root.closest('.table, table, .mf-select-menu')) return;
		if (root.matches('.cbi-value')) preparePanel(root.parentElement);
		else {
			preparePanel(root);
			root.querySelectorAll(panelSelector).forEach(preparePanel);
		}
	}

	// Only fade a tab edge while more options are available in that direction.
	function updateRail(rail) {
		var more = rail.scrollWidth - rail.clientWidth;
		var left = rail.scrollLeft > 2;
		var right = more - rail.scrollLeft > 2;
		if (more > 2 && (left || right))
			setAttrIfChanged(rail, 'data-mf-more', left && right ? 'both' : (left ? 'left' : 'right'));
		else
			removeAttrIfPresent(rail, 'data-mf-more');
	}

	main.addEventListener('scroll', function(event) {
		if (event.target.matches && event.target.matches(tabs))
			updateRail(event.target);
	}, { capture: true, passive: true });

	var lastWidth = 0;
	function fitTabs() {
		if (lastWidth === main.clientWidth) return;
		lastWidth = main.clientWidth;
		main.querySelectorAll(tabs).forEach(function(rail) {
			var selected = rail.querySelector(':scope > li:is(.active, .cbi-tab) > a');
			if (selected) alignTab(selected);
			else updateRail(rail);
		});
	}
	if (typeof ResizeObserver === 'function')
		new ResizeObserver(fitTabs).observe(main);
	else
		window.addEventListener('resize', fitTabs);

	function alignTab(link) {
		var rail = link.closest(tabs);
		if (!rail) return;
		if (rail.scrollWidth <= rail.clientWidth) return updateRail(rail);
		var edge = rail.getBoundingClientRect();
		var item = link.getBoundingClientRect();
		var delta = item.left < edge.left + 6 ? item.left - edge.left - 6
			: item.right > edge.right - 6 ? item.right - edge.right + 6 : 0;
		if (delta) rail.scrollLeft += delta;
		updateRail(rail);
	}

	function findLink(event) {
		return event.target.closest('ul.tabs > li > a, ul.cbi-tabmenu > li > a');
	}
	main.addEventListener('keydown', function(event) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
			return;
		var key = event.key;
		if (key !== 'ArrowRight' && key !== 'ArrowLeft' && key !== 'Home' && key !== 'End') return;
		var link = findLink(event);
		if (!link) return;
		var items = Array.from(link.closest(tabs).querySelectorAll(':scope > li > a'))
			.filter(function(a) { return a.getClientRects().length && a.getAttribute('aria-disabled') !== 'true'; });
		var index = items.indexOf(link);
		if (index < 0) return;
		event.preventDefault();
		var next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
			: (index + (key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length;
		items[next].focus({ preventScroll: true });
	});
	main.addEventListener('focusin', function(event) {
		var link = findLink(event);
		if (link) alignTab(link);
	});
	main.addEventListener('click', function(event) {
		var link = findLink(event);
		if (link) alignTab(link);
	});

	observe(function(root) {
		if (!root || root.nodeType !== 1 || !root.closest('#maincontent')) return;
		prepareFields(root);
		if (root.matches('.cbi-map-descr')) enhanceIntro(root);
		else root.querySelectorAll('.cbi-map-descr').forEach(enhanceIntro);
		var actions = root.closest('.cbi-page-actions');
		if (actions) enhanceActions(actions);
		else root.querySelectorAll('.cbi-page-actions').forEach(enhanceActions);
		var selector = 'ul.tabs > li.active > a, ul.cbi-tabmenu > li.cbi-tab > a';
		if (root.matches(selector)) alignTab(root);
		else root.querySelectorAll(selector).forEach(alignTab);
	});
}
