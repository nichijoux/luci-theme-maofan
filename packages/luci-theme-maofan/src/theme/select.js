function mountThemeSelects(observeLuciContainers, createSvgEl) {
	/* ============================================================================
	 * Unified Custom Select Component (window.mfSelect) + Native LuCI <select> Upgrader
	 * Replaces ugly OS-native select popups with MaoFan portal dropdown everywhere
	 * ============================================================================ */
	var activeSelect = null;
	var selectId = 0;
	var selectGlobalsBound = false;

	function closeActiveSelect(restoreFocus) {
		if (activeSelect)
			activeSelect.close(!!restoreFocus);
	}

	function bindSelectGlobals() {
		if (selectGlobalsBound)
			return;
		selectGlobalsBound = true;

		document.addEventListener('mousedown', function(ev) {
			if (!activeSelect)
				return;
			if (activeSelect.el.contains(ev.target) || (activeSelect.menu && activeSelect.menu.contains(ev.target)))
				return;
			activeSelect.close(false);
		}, true);

		document.addEventListener('keydown', function(ev) {
			if (!activeSelect || ev.isComposing || ev.keyCode === 229)
				return;
			var editing = ev.target === activeSelect.filter;
			if (editing && (ev.key === 'Home' || ev.key === 'End' || ev.key === ' ')) return;
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.close(true);
			} else if (ev.key === 'ArrowDown') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.move(1);
			} else if (ev.key === 'ArrowUp') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.move(-1);
			} else if (ev.key === 'Home') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.moveEdge(true);
			} else if (ev.key === 'End') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.moveEdge(false);
			} else if (ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				ev.stopImmediatePropagation();
				activeSelect.commitActive();
			} else if (ev.key === 'Tab') {
				activeSelect.close(editing);
			}
		}, true);

		function repositionActive() {
			if (activeSelect) activeSelect.reposition();
		}
		window.addEventListener('resize', repositionActive);
		if (window.visualViewport)
			window.visualViewport.addEventListener('resize', repositionActive);

		window.addEventListener('scroll', function(ev) {
			if (!activeSelect)
				return;
			if (activeSelect.menu && (ev.target === activeSelect.menu || activeSelect.menu.contains(ev.target)))
				return;
			activeSelect.close(false);
		}, true);
	}

	function normalizeSelectOptions(list) {
		var out = [];
		(list || []).forEach(function(item) {
			if (Array.isArray(item)) {
				out.push({
					value: item[0] == null ? '' : String(item[0]),
					label: item[1] == null ? String(item[0] || '') : String(item[1]),
					disabled: !!item[2],
					group: item[3] ? String(item[3]) : ''
				});
			} else if (item && typeof item === 'object') {
				out.push({
					value: item.value == null ? '' : String(item.value),
					label: item.label == null ? String(item.value || '') : String(item.label),
					disabled: !!item.disabled,
					group: item.group ? String(item.group) : ''
				});
			}
		});
		return out;
	}

	function createSelectInstance(opts) {
		opts = opts || {};
		bindSelectGlobals();

		var options = normalizeSelectOptions(opts.options);
		var currentValue = '';
		var isOpen = false;
		var isDisabled = !!opts.disabled;
		var placeholder = opts.placeholder || '请选择';
		var activeIdx = -1;
		var closeTimer = null;
		var optButtons = [];

		var wrap = document.createElement('div');
		wrap.className = 'mf-select' + (opts.className ? (' ' + opts.className) : '');

		var trigger = document.createElement('button');
		trigger.type = 'button';
		trigger.className = 'mf-select-trigger';
		trigger.setAttribute('role', 'combobox');
		trigger.setAttribute('aria-haspopup', 'listbox');
		trigger.setAttribute('aria-expanded', 'false');
		if (opts.ariaLabel)
			trigger.setAttribute('aria-label', opts.ariaLabel);

		var valSpan = document.createElement('span');
		valSpan.className = 'mf-select-value';

		var chev = createSvgEl('svg', {
			viewBox: '0 0 24 24',
			'aria-hidden': 'true',
			'class': 'mf-select-chevron'
		});
		chev.appendChild(createSvgEl('path', { d: 'M6 9l6 6 6-6' }));

		trigger.appendChild(valSpan);
		trigger.appendChild(chev);
		wrap.appendChild(trigger);

		var menu = document.createElement('div');
		menu.className = 'mf-select-menu';
		var list = document.createElement('div');
		list.id = 'mf-options-' + (++selectId);
		list.setAttribute('role', 'listbox');
		trigger.setAttribute('aria-controls', list.id);
		var filter = null;
		var noResults = null;
		var groupLabels = [];

		function makeFilter() {
			filter = document.createElement('input');
			filter.type = 'search';
			filter.className = 'mf-select-search';
			filter.placeholder = '搜索选项';
			filter.autocomplete = 'off';
			filter.spellcheck = false;
			filter.setAttribute('role', 'combobox');
			filter.setAttribute('aria-label', filter.placeholder);
			filter.setAttribute('aria-autocomplete', 'list');
			filter.setAttribute('aria-expanded', 'true');
			filter.setAttribute('aria-controls', list.id);
			filter.addEventListener('input', filterOptions);
			noResults = document.createElement('div');
			noResults.className = 'mf-select-empty';
			noResults.setAttribute('role', 'status');
			noResults.textContent = '无匹配选项';
		}

		function filterOptions() {
			var term = filter.value.trim().toLowerCase();
			var first = -1, matched = 0;
			groupLabels.forEach(function(group) { group.hidden = true; });
			optButtons.forEach(function(button, idx) {
				var item = options[idx];
				var match = !term || (item.label + ' ' + item.value + ' ' + item.group).toLowerCase().indexOf(term) >= 0;
				button.hidden = !match;
				if (!match) return;
				if (button._group) button._group.hidden = false;
				if (!item.disabled && first < 0) first = idx;
				matched++;
			});
			noResults.hidden = !!matched;
			menu.scrollTop = 0;
			setActiveIndex(first, false);
			positionMenu();
		}

		function findIndexByValue(val) {
			for (var i = 0; i < options.length; i++) {
				if (options[i].value === val)
					return i;
			}
			return -1;
		}

		function updateTriggerView() {
			var idx = findIndexByValue(currentValue);
			if (idx !== -1) {
				valSpan.textContent = options[idx].label;
				valSpan.classList.remove('is-placeholder');
				setTooltip(trigger, options[idx].label, 'top');
				trigger.setAttribute('data-mf-tooltip-when', 'overflow');
			} else {
				valSpan.textContent = placeholder;
				valSpan.classList.add('is-placeholder');
				setTooltip(trigger, '');
			}
			trigger.disabled = isDisabled;
			wrap.classList.toggle('is-disabled', isDisabled);
		}

		function setActiveIndex(idx, scroll) {
			activeIdx = idx;
			var active = optButtons[idx];
			[trigger, filter].forEach(function(node) {
				if (!node) return;
				if (active) node.setAttribute('aria-activedescendant', active.id);
				else node.removeAttribute('aria-activedescendant');
			});
			for (var i = 0; i < optButtons.length; i++) {
				var btn = optButtons[i];
				var on = Number(btn.dataset.idx) === idx;
				btn.classList.toggle('is-active', on);
				if (on && scroll) {
					try { btn.scrollIntoView({ block: 'nearest' }); } catch (e) {}
				}
			}
		}

		function renderMenuItems() {
			// A native refresh must not detach a focused search field.
			if (!list.parentNode)
				menu.appendChild(list);
			list.textContent = '';
			optButtons = [];
			groupLabels = [];
			if (options.length >= 12) {
				if (!filter) makeFilter();
				noResults.hidden = true;
				if (!filter.parentNode) {
					menu.insertBefore(filter, list);
					menu.insertBefore(noResults, list);
				}
			} else if (filter && filter.parentNode) {
				if (document.activeElement === filter)
					trigger.focus({ preventScroll: true });
				filter.value = '';
				filter.remove();
				noResults.remove();
			}
			var lastGroup = '';
			for (var i = 0; i < options.length; i++) {
				var opt = options[i];
				if (opt.group && opt.group !== lastGroup) {
					var gEl = document.createElement('div');
					gEl.className = 'mf-select-group';
					gEl.textContent = opt.group;
					list.appendChild(gEl);
					groupLabels.push(gEl);
					lastGroup = opt.group;
				}
				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'mf-select-opt';
				btn.setAttribute('role', 'option');
				btn.id = list.id + '-' + i;
				btn.tabIndex = -1;
				if (opt.group) btn._group = gEl;
				btn.dataset.idx = String(i);
				var selected = opt.value === currentValue;
				btn.setAttribute('aria-selected', String(selected));
				if (selected)
					btn.classList.add('is-selected');
				if (opt.disabled) {
					btn.disabled = true;
					btn.classList.add('is-disabled');
				}

				var lbl = document.createElement('span');
				lbl.className = 'mf-select-opt-label';
				lbl.textContent = opt.label;
				btn.appendChild(lbl);

				var chk = createSvgEl('svg', {
					viewBox: '0 0 24 24',
					'aria-hidden': 'true',
					'class': 'mf-select-check'
				});
				chk.appendChild(createSvgEl('path', { d: 'M5 13l4 4L19 7' }));
				btn.appendChild(chk);

				(function(index, item) {
					btn.addEventListener('mousemove', function() {
						if (index !== activeIdx && !item.disabled)
							setActiveIndex(index, false);
					});
					btn.addEventListener('click', function(ev) {
						ev.preventDefault();
						ev.stopPropagation();
						if (item.disabled)
							return;
						selectByIndex(index);
					});
				})(i, opt);

				list.appendChild(btn);
				optButtons.push(btn);
			}
			if (filter && filter.parentNode === menu && filter.value) filterOptions();
			else setActiveIndex(findIndexByValue(currentValue), false);
		}

		function positionMenu() {
			if (!isOpen)
				return;
			var rect = trigger.getBoundingClientRect();
			if (rect.width === 0 && rect.height === 0) {
				close(false);
				return;
			}
			var vw = window.innerWidth;
			var visual = window.visualViewport;
			var viewportTop = visual ? visual.offsetTop : 0;
			var vh = visual ? visual.height + viewportTop : window.innerHeight;
			var gap = 6;
			var pad = 10;
			var minW = Math.min(vw - pad * 2, Math.max(rect.width, options.length >= 12 ? 240 : 140));
			var maxW = Math.min(vw - pad * 2, Math.max(rect.width, 420));

			menu.style.minWidth = minW + 'px';
			menu.style.maxWidth = maxW + 'px';
			menu.style.maxHeight = '280px';
			menu.style.top = '0px';
			menu.style.left = '0px';

			var mRect = menu.getBoundingClientRect();
			var menuW = Math.min(Math.max(mRect.width, minW), maxW);
			var spaceBelow = vh - rect.bottom - gap - pad;
			var spaceAbove = rect.top - viewportTop - gap - pad;
			var flipUp = spaceBelow < Math.min(mRect.height, 180) && spaceAbove > spaceBelow;
			var availH = Math.max(96, Math.min(280, flipUp ? spaceAbove : spaceBelow));

			menu.style.maxHeight = availH + 'px';
			var finalH = Math.min(mRect.height, availH);
			var top = flipUp
				? rect.top - finalH - gap : rect.bottom + gap;
			top = Math.max(viewportTop + pad, Math.min(vh - finalH - pad, top));
			var left = Math.min(Math.max(pad, rect.left), Math.max(pad, vw - menuW - pad));

			menu.classList.toggle('is-up', flipUp);
			menu.style.top = Math.round(top) + 'px';
			menu.style.left = Math.round(left) + 'px';
		}

		function selectByIndex(idx) {
			if (idx < 0 || idx >= options.length || options[idx].disabled)
				return;
			var nextVal = options[idx].value;
			var changed = nextVal !== currentValue;
			currentValue = nextVal;
			updateTriggerView();
			close(true);
			if (changed) {
				if (typeof opts.onChange === 'function')
					opts.onChange(currentValue, options[idx]);
				if (typeof ctrl.onchange === 'function')
					ctrl.onchange({ target: ctrl, value: currentValue });
			}
		}

		function move(delta) {
			if (!options.length)
				return;
			var start = activeIdx;
			if (start < 0)
				start = delta > 0 ? -1 : options.length;
			for (var step = 0; step < options.length; step++) {
				var next = (start + delta * (step + 1) + options.length * 2) % options.length;
				if (!options[next].disabled && !optButtons[next].hidden) {
					setActiveIndex(next, true);
					return;
				}
			}
		}

		function moveEdge(first) {
			if (!options.length)
				return;
			var idx = first ? 0 : options.length - 1;
			var step = first ? 1 : -1;
			while (idx >= 0 && idx < options.length) {
				if (!options[idx].disabled && !optButtons[idx].hidden) {
					setActiveIndex(idx, true);
					return;
				}
				idx += step;
			}
		}

		function commitActive() {
			if (activeIdx >= 0 && activeIdx < options.length && !options[activeIdx].disabled && !optButtons[activeIdx].hidden)
				selectByIndex(activeIdx);
			else
				close(true);
		}

		function open() {
			if (isDisabled || isOpen || !options.length)
				return;
			if (activeSelect && activeSelect !== ctrl)
				activeSelect.close(false);
			if (closeTimer) {
				clearTimeout(closeTimer);
				closeTimer = null;
			}
			if (filter) filter.value = '';
			isOpen = true;
			activeSelect = ctrl;
			renderMenuItems();
			if (!menu.parentNode)
				document.body.appendChild(menu);
			positionMenu();
			var selIdx = findIndexByValue(currentValue);
			if (selIdx !== -1 && !options[selIdx].disabled) {
				setActiveIndex(selIdx, true);
			} else {
				moveEdge(true);
			}
			if (filter && filter.parentNode === menu && (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches))
				filter.focus({ preventScroll: true });
			wrap.classList.add('is-open');
			trigger.setAttribute('aria-expanded', 'true');
			requestAnimationFrame(function() {
				if (isOpen)
					menu.classList.add('is-open');
			});
		}

		function close(restoreFocus) {
			if (!isOpen)
				return;
			isOpen = false;
			if (activeSelect === ctrl)
				activeSelect = null;
			wrap.classList.remove('is-open');
			menu.classList.remove('is-open');
			trigger.setAttribute('aria-expanded', 'false');
			trigger.removeAttribute('aria-activedescendant');
			if (closeTimer)
				clearTimeout(closeTimer);
			closeTimer = setTimeout(function() {
				closeTimer = null;
				if (!isOpen && menu.parentNode)
					menu.parentNode.removeChild(menu);
			}, 160);
			if (restoreFocus) {
				try { trigger.focus({ preventScroll: true }); } catch (e) { trigger.focus(); }
			}
		}

		function setValue(val) {
			var s = val == null ? '' : String(val);
			if (findIndexByValue(s) !== -1)
				currentValue = s;
			else
				currentValue = '';
			updateTriggerView();
			if (isOpen)
				renderMenuItems();
		}

		function setOptions(list, nextVal) {
			options = normalizeSelectOptions(list);
			var value = arguments.length >= 2 ? nextVal : currentValue;
			if (arguments.length < 2 && findIndexByValue(value) === -1)
				value = options.length ? options[0].value : '';
			setValue(value);
			if (isOpen && !options.length)
				close(true);
			else if (isOpen)
				positionMenu();
		}

		function setDisabled(flag) {
			isDisabled = !!flag;
			if (isDisabled && isOpen)
				close(false);
			updateTriggerView();
		}

		trigger.addEventListener('click', function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (isOpen)
				close(false);
			else
				open();
		});

		trigger.addEventListener('keydown', function(ev) {
			if (isOpen)
				return;
			if (ev.isComposing || ev.keyCode === 229) return;
			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				open();
			}
		});

		var ctrl = {
			el: wrap,
			trigger: trigger,
			menu: menu,
			get filter() { return filter; },
			onchange: null,
			open: open,
			close: close,
			reposition: positionMenu,
			move: move,
			moveEdge: moveEdge,
			commitActive: commitActive,
			getValue: function() { return currentValue; },
			setValue: setValue,
			setOptions: setOptions,
			setDisabled: setDisabled,
			destroy: function() {
				close(false);
				if (menu.parentNode)
					menu.parentNode.removeChild(menu);
			}
		};

		Object.defineProperty(ctrl, 'value', {
			get: function() { return currentValue; },
			set: function(v) { setValue(v); }
		});
		Object.defineProperty(ctrl, 'disabled', {
			get: function() { return isDisabled; },
			set: function(v) { setDisabled(v); }
		});

		if (opts.value != null)
			setValue(opts.value);
		else if (options.length)
			setValue(options[0].value);
		else
			updateTriggerView();

		return ctrl;
	}

	var nativeValDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
	var nativeIdxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

	function readNativeSelectOptions(sel) {
		var list = [];
		Array.from(sel.children).forEach(function(child) {
			if (child.tagName === 'OPTGROUP') {
				var grp = child.label || '';
				Array.from(child.children).forEach(function(opt) {
					if (opt.tagName === 'OPTION') {
						list.push({
							value: opt.value,
							label: opt.textContent,
							disabled: !!(child.disabled || opt.disabled),
							group: grp
						});
					}
				});
			} else if (child.tagName === 'OPTION') {
				list.push({
					value: child.value,
					label: child.textContent,
					disabled: !!child.disabled,
					group: ''
				});
			}
		});
		return list;
	}

	function enhanceNativeSelect(sel) {
		if (!sel || sel.tagName !== 'SELECT')
			return;
		if (sel._mfSelectCtrl || sel.multiple || (sel.size && sel.size > 1) || sel.dataset.mfNative === 'true')
			return;
		if (!sel.parentNode)
			return;

		var syncingFromCustom = false;
		var host = sel.parentElement && sel.parentElement.classList.contains('cbi-select') ? sel.parentElement : null;

		var field = sel.closest('.cbi-value');
		var label = (sel.labels && sel.labels[0]) || (field && field.querySelector('.cbi-value-title'));
		var ctrl = createSelectInstance({
			options: readNativeSelectOptions(sel),
			value: sel.value,
			disabled: sel.disabled,
			ariaLabel: sel.getAttribute('aria-label') || (label && normalizeText(label.textContent)) || sel.getAttribute('title') || '',
			className: 'mf-select-cbi',
			onChange: function(val) {
				syncingFromCustom = true;
				try {
					if (nativeValDesc && nativeValDesc.set)
						nativeValDesc.set.call(sel, val);
					else
						sel.value = val;
					sel.dispatchEvent(new Event('input', { bubbles: true }));
					sel.dispatchEvent(new Event('change', { bubbles: true }));
				} finally {
					syncingFromCustom = false;
				}
			}
		});

		sel._mfSelectCtrl = ctrl;
		sel.classList.add('mf-native-select-hidden');
		sel.tabIndex = -1;
		sel.setAttribute('aria-hidden', 'true');

		if (host) {
			host.classList.add('mf-select-host');
			host.appendChild(ctrl.el);
		} else {
			sel.parentNode.insertBefore(ctrl.el, sel.nextSibling);
		}

		function syncFromNative() {
			if (syncingFromCustom)
				return;
			var hidden = sel.hidden || sel.style.display === 'none' || sel.classList.contains('hidden');
			ctrl.el.style.display = hidden ? 'none' : '';
			var invalid = sel.classList.contains('cbi-input-invalid') || sel.getAttribute('aria-invalid') === 'true';
			ctrl.el.classList.toggle('is-invalid', invalid);
			ctrl.trigger.setAttribute('aria-invalid', String(invalid));
			ctrl.setDisabled(sel.disabled);
			var curVal = nativeValDesc && nativeValDesc.get ? nativeValDesc.get.call(sel) : sel.value;
			ctrl.setOptions(readNativeSelectOptions(sel), curVal);
		}

		if (nativeValDesc && nativeValDesc.get && nativeValDesc.set) {
			try {
				Object.defineProperty(sel, 'value', {
					configurable: true,
					get: function() { return nativeValDesc.get.call(this); },
					set: function(v) {
						nativeValDesc.set.call(this, v);
						if (!syncingFromCustom)
							ctrl.setValue(nativeValDesc.get.call(this));
					}
				});
			} catch (e) {}
		}

		if (nativeIdxDesc && nativeIdxDesc.get && nativeIdxDesc.set) {
			try {
				Object.defineProperty(sel, 'selectedIndex', {
					configurable: true,
					get: function() { return nativeIdxDesc.get.call(this); },
					set: function(v) {
						nativeIdxDesc.set.call(this, v);
						if (!syncingFromCustom)
							ctrl.setValue(nativeValDesc && nativeValDesc.get ? nativeValDesc.get.call(this) : this.value);
					}
				});
			} catch (e) {}
		}

		sel.addEventListener('change', syncFromNative);
		sel.addEventListener('focus', function() {
			if (ctrl.el.style.display !== 'none')
				ctrl.trigger.focus();
		});

		if (typeof MutationObserver === 'function') {
			var mo = new MutationObserver(syncFromNative);
			mo.observe(sel, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['disabled', 'class', 'style', 'hidden', 'aria-invalid']
			});
			sel._mfSelectObserver = mo;
		}

		syncFromNative();
	}

	function enhanceNativeSelectsIn(container) {
		if (!container || container.nodeType !== 1)
			return;
		if (container.tagName === 'SELECT') {
			enhanceNativeSelect(container);
			return;
		}
		var list = container.querySelectorAll('select');
		for (var i = 0; i < list.length; i++)
			enhanceNativeSelect(list[i]);
	}

	var api = {
		create: createSelectInstance,
		enhance: enhanceNativeSelect,
		closeAll: function() { closeActiveSelect(false); }
	};
	window.mfSelect = api;

	function initNativeSelectUpgrader() {
		observeLuciContainers(enhanceNativeSelectsIn);
	}

	initNativeSelectUpgrader();
	return api;
}
