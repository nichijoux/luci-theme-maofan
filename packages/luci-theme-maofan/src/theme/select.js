function mountThemeSelects(observeLuciContainers, createSvgEl) {
	/* ============================================================================
	 * Unified Custom Select Component (window.mfSelect) + Native LuCI <select> Upgrader
	 * Replaces ugly OS-native select popups with MaoFan portal dropdown everywhere
	 * ============================================================================ */
	var activeSelect = null;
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
			if (!activeSelect)
				return;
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
				activeSelect.close(false);
			}
		}, true);

		window.addEventListener('resize', function() {
			if (activeSelect)
				activeSelect.reposition();
		});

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
		menu.setAttribute('role', 'listbox');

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
				trigger.title = options[idx].label;
			} else {
				valSpan.textContent = placeholder;
				valSpan.classList.add('is-placeholder');
				trigger.title = '';
			}
			trigger.disabled = isDisabled;
			wrap.classList.toggle('is-disabled', isDisabled);
		}

		function setActiveIndex(idx, scroll) {
			activeIdx = idx;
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
			menu.textContent = '';
			optButtons = [];
			var lastGroup = '';
			for (var i = 0; i < options.length; i++) {
				var opt = options[i];
				if (opt.group && opt.group !== lastGroup) {
					var gEl = document.createElement('div');
					gEl.className = 'mf-select-group';
					gEl.textContent = opt.group;
					menu.appendChild(gEl);
					lastGroup = opt.group;
				}
				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'mf-select-opt';
				btn.setAttribute('role', 'option');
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
					btn.addEventListener('mouseenter', function() {
						if (!item.disabled)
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

				menu.appendChild(btn);
				optButtons.push(btn);
			}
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
			var vh = window.innerHeight;
			var gap = 6;
			var pad = 10;
			var minW = Math.max(rect.width, 140);
			var maxW = Math.min(vw - pad * 2, Math.max(rect.width, 420));

			menu.style.minWidth = minW + 'px';
			menu.style.maxWidth = maxW + 'px';
			menu.style.maxHeight = '280px';
			menu.style.top = '0px';
			menu.style.left = '0px';

			var mRect = menu.getBoundingClientRect();
			var menuW = Math.min(Math.max(mRect.width, minW), maxW);
			var spaceBelow = vh - rect.bottom - gap - pad;
			var spaceAbove = rect.top - gap - pad;
			var flipUp = spaceBelow < Math.min(mRect.height, 180) && spaceAbove > spaceBelow;
			var availH = Math.max(96, Math.min(280, flipUp ? spaceAbove : spaceBelow));

			menu.style.maxHeight = availH + 'px';
			var finalH = Math.min(mRect.height, availH);
			var top = flipUp
				? Math.max(pad, rect.top - finalH - gap)
				: Math.min(vh - finalH - pad, rect.bottom + gap);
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
				if (!options[next].disabled) {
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
				if (!options[idx].disabled) {
					setActiveIndex(idx, true);
					return;
				}
				idx += step;
			}
		}

		function commitActive() {
			if (activeIdx >= 0 && activeIdx < options.length && !options[activeIdx].disabled)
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
			if (arguments.length >= 2) {
				setValue(nextVal);
			} else if (findIndexByValue(currentValue) === -1) {
				currentValue = options.length ? options[0].value : '';
				updateTriggerView();
			} else {
				updateTriggerView();
			}
			if (isOpen) {
				renderMenuItems();
				positionMenu();
			}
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
			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
				ev.preventDefault();
				open();
			}
		});

		var ctrl = {
			el: wrap,
			trigger: trigger,
			menu: menu,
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

		var ctrl = createSelectInstance({
			options: readNativeSelectOptions(sel),
			value: sel.value,
			disabled: sel.disabled,
			ariaLabel: sel.getAttribute('aria-label') || sel.getAttribute('title') || '',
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
			ctrl.el.classList.toggle('is-invalid', sel.classList.contains('cbi-input-invalid'));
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
				attributeFilter: ['disabled', 'class', 'style', 'hidden']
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
		observeLuciContainers(function(target) {
			enhanceNativeSelectsIn(target);
			if (typeof MutationObserver === 'function') {
				new MutationObserver(function(mutations) {
					for (var i = 0; i < mutations.length; i++) {
						var mut = mutations[i];
						if (mut.addedNodes && mut.addedNodes.length) {
							for (var j = 0; j < mut.addedNodes.length; j++) {
								var n = mut.addedNodes[j];
								if (n && n.nodeType === 1 && !n.classList.contains('mf-select') && !n.classList.contains('mf-select-menu'))
									enhanceNativeSelectsIn(n);
							}
						}
					}
				}).observe(target, { childList: true, subtree: true });
			}
		});
	}

	initNativeSelectUpgrader();
	return api;
}
