function mountThemeSelects(observeLuciContainers, createSvgEl) {
	/* Unified Custom Select Component (window.mfSelect) + Native LuCI <select> Upgrader */
	let activeSelect = null, selectGlobalsBound = false;

	function bindSelectGlobals() {
		if (selectGlobalsBound) return;
		selectGlobalsBound = true;
		document.addEventListener('mousedown', ev => {
			if (activeSelect && !activeSelect.el.contains(ev.target) && !activeSelect.menu?.contains(ev.target))
				activeSelect.close(false);
		}, true);
		document.addEventListener('keydown', ev => {
			if (!activeSelect) return;
			if (ev.key === 'Tab') { activeSelect.close(false); return; }
			const actions = {
				Escape: () => activeSelect.close(true), ArrowDown: () => activeSelect.move(1),
				ArrowUp: () => activeSelect.move(-1), Home: () => activeSelect.moveEdge(true),
				End: () => activeSelect.moveEdge(false), Enter: () => activeSelect.commitActive(),
				' ': () => activeSelect.commitActive()
			};
			if (actions[ev.key]) { ev.preventDefault(); ev.stopImmediatePropagation(); actions[ev.key](); }
		}, true);
		window.addEventListener('resize', () => activeSelect?.reposition());
		window.addEventListener('scroll', ev => {
			if (activeSelect && ev.target !== activeSelect.menu && !activeSelect.menu?.contains(ev.target))
				activeSelect.close(false);
		}, true);
	}

	function normalizeSelectOptions(list) {
		const out = [];
		for (const item of (list || [])) {
			const arr = Array.isArray(item);
			if (!arr && (!item || typeof item !== 'object')) continue;
			const [val, lbl, dis, grp] = arr ? item : [item.value, item.label, item.disabled, item.group];
			out.push({
				value: val == null ? '' : String(val),
				label: lbl == null ? String(val || '') : String(lbl),
				disabled: !!dis, group: grp ? String(grp) : ''
			});
		}
		return out;
	}

	function createSelectInstance(opts = {}) {
		bindSelectGlobals();
		let options = normalizeSelectOptions(opts.options);
		let currentValue = '', isOpen = false, isDisabled = !!opts.disabled;
		const placeholder = opts.placeholder || '请选择';
		let activeIdx = -1, closeTimer = null, optButtons = [];

		const valSpan = mfEl('span', 'mf-select-value');
		const chev = createSvgIcon('M6 9l6 6 6-6', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-select-chevron' });
		const trigger = mfEl('button', 'mf-select-trigger', null, {
			type: 'button', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': opts.ariaLabel || null
		}, [valSpan, chev]);
		const wrap = mfEl('div', `mf-select${opts.className ? ' ' + opts.className : ''}`, null, null, [trigger]);
		const menu = mfEl('div', 'mf-select-menu', null, { role: 'listbox' });

		const findIndex = val => options.findIndex(o => o.value === val);
		function updateTrigger() {
			const idx = findIndex(currentValue), found = idx !== -1;
			valSpan.textContent = found ? options[idx].label : placeholder;
			valSpan.classList.toggle('is-placeholder', !found);
			trigger.title = found ? options[idx].label : '';
			trigger.disabled = isDisabled;
			wrap.classList.toggle('is-disabled', isDisabled);
		}
		function setActiveIndex(idx, scroll) {
			activeIdx = idx;
			optButtons.forEach(btn => {
				const on = Number(btn.dataset.idx) === idx;
				btn.classList.toggle('is-active', on);
				if (on && scroll) { try { btn.scrollIntoView({ block: 'nearest' }); } catch {} }
			});
		}
		function renderMenuItems() {
			menu.textContent = '';
			optButtons = [];
			let lastGroup = '';
			options.forEach((opt, i) => {
				if (opt.group && opt.group !== lastGroup) {
					menu.appendChild(mfEl('div', 'mf-select-group', opt.group));
					lastGroup = opt.group;
				}
				const selected = opt.value === currentValue;
				const chk = createSvgIcon('M5 13l4 4L19 7', { viewBox: '0 0 24 24', 'aria-hidden': 'true', 'class': 'mf-select-check' });
				const btn = mfEl('button', `mf-select-opt${selected ? ' is-selected' : ''}${opt.disabled ? ' is-disabled' : ''}`, null,
					{ type: 'button', role: 'option', 'aria-selected': String(selected) }, [mfEl('span', 'mf-select-opt-label', opt.label), chk]);
				btn.dataset.idx = String(i);
				if (opt.disabled) btn.disabled = true;
				btn.addEventListener('mouseenter', () => { if (!opt.disabled) setActiveIndex(i, false); });
				btn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); if (!opt.disabled) selectByIndex(i); });
				menu.appendChild(btn);
				optButtons.push(btn);
			});
		}
		function positionMenu() {
			if (!isOpen) return;
			const rect = trigger.getBoundingClientRect();
			if (rect.width === 0 && rect.height === 0) { close(false); return; }
			const vw = window.innerWidth, vh = window.innerHeight, gap = 6, pad = 10;
			const minW = Math.max(rect.width, 140), maxW = Math.min(vw - pad * 2, Math.max(rect.width, 420));
			Object.assign(menu.style, { minWidth: `${minW}px`, maxWidth: `${maxW}px`, maxHeight: '280px', top: '0px', left: '0px' });
			const mRect = menu.getBoundingClientRect();
			const menuW = Math.min(Math.max(mRect.width, minW), maxW);
			const spaceBelow = vh - rect.bottom - gap - pad, spaceAbove = rect.top - gap - pad;
			const flipUp = spaceBelow < Math.min(mRect.height, 180) && spaceAbove > spaceBelow;
			const availH = Math.max(96, Math.min(280, flipUp ? spaceAbove : spaceBelow));
			const finalH = Math.min(mRect.height, availH);
			const top = flipUp ? Math.max(pad, rect.top - finalH - gap) : Math.min(vh - finalH - pad, rect.bottom + gap);
			const left = Math.min(Math.max(pad, rect.left), Math.max(pad, vw - menuW - pad));
			menu.classList.toggle('is-up', flipUp);
			Object.assign(menu.style, { maxHeight: `${availH}px`, top: `${Math.round(top)}px`, left: `${Math.round(left)}px` });
		}
		function selectByIndex(idx) {
			if (idx < 0 || idx >= options.length || options[idx].disabled) return;
			const changed = options[idx].value !== currentValue;
			currentValue = options[idx].value;
			updateTrigger(); close(true);
			if (changed) {
				opts.onChange?.(currentValue, options[idx]);
				ctrl.onchange?.({ target: ctrl, value: currentValue });
			}
		}
		function move(delta) {
			if (!options.length) return;
			const start = activeIdx < 0 ? (delta > 0 ? -1 : options.length) : activeIdx;
			for (let s = 0; s < options.length; s++) {
				const next = (start + delta * (s + 1) + options.length * 2) % options.length;
				if (!options[next].disabled) { setActiveIndex(next, true); return; }
			}
		}
		function moveEdge(first) {
			const step = first ? 1 : -1;
			for (let i = first ? 0 : options.length - 1; i >= 0 && i < options.length; i += step)
				if (!options[i].disabled) { setActiveIndex(i, true); return; }
		}
		function commitActive() {
			if (activeIdx >= 0 && activeIdx < options.length && !options[activeIdx].disabled) selectByIndex(activeIdx);
			else close(true);
		}
		function open() {
			if (isDisabled || isOpen || !options.length) return;
			if (activeSelect && activeSelect !== ctrl) activeSelect.close(false);
			clearTimeout(closeTimer); closeTimer = null;
			isOpen = true; activeSelect = ctrl;
			renderMenuItems();
			if (!menu.parentNode) document.body.appendChild(menu);
			positionMenu();
			const selIdx = findIndex(currentValue);
			if (selIdx !== -1 && !options[selIdx].disabled) setActiveIndex(selIdx, true); else moveEdge(true);
			wrap.classList.add('is-open');
			trigger.setAttribute('aria-expanded', 'true');
			requestAnimationFrame(() => { if (isOpen) menu.classList.add('is-open'); });
		}
		function close(restoreFocus) {
			if (!isOpen) return;
			isOpen = false;
			if (activeSelect === ctrl) activeSelect = null;
			wrap.classList.remove('is-open'); menu.classList.remove('is-open');
			trigger.setAttribute('aria-expanded', 'false');
			clearTimeout(closeTimer);
			closeTimer = setTimeout(() => { closeTimer = null; if (!isOpen) menu.parentNode?.removeChild(menu); }, 160);
			if (restoreFocus) { try { trigger.focus({ preventScroll: true }); } catch { trigger.focus(); } }
		}
		function setValue(val) {
			const s = val == null ? '' : String(val);
			currentValue = findIndex(s) !== -1 ? s : '';
			updateTrigger();
			if (isOpen) renderMenuItems();
		}
		function setOptions(list, nextVal) {
			options = normalizeSelectOptions(list);
			if (arguments.length >= 2) setValue(nextVal);
			else { if (findIndex(currentValue) === -1) currentValue = options[0]?.value || ''; updateTrigger(); }
			if (isOpen) { renderMenuItems(); positionMenu(); }
		}
		function setDisabled(flag) { isDisabled = !!flag; if (isDisabled && isOpen) close(false); updateTrigger(); }

		trigger.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); isOpen ? close(false) : open(); });
		trigger.addEventListener('keydown', ev => {
			if (!isOpen && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(ev.key)) { ev.preventDefault(); open(); }
		});

		const ctrl = {
			el: wrap, trigger, menu, onchange: null, open, close, reposition: positionMenu,
			move, moveEdge, commitActive, getValue: () => currentValue, setValue, setOptions, setDisabled,
			destroy() { close(false); menu.parentNode?.removeChild(menu); }
		};
		Object.defineProperties(ctrl, {
			value: { get: () => currentValue, set: setValue },
			disabled: { get: () => isDisabled, set: setDisabled }
		});
		if (opts.value != null) setValue(opts.value);
		else if (options.length) setValue(options[0].value);
		else updateTrigger();
		return ctrl;
	}

	const nativeValDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
	const nativeIdxDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');

	function readNativeOptions(sel) {
		const list = [];
		const pushOpt = (opt, group, grpDis) => {
			if (opt.tagName === 'OPTION')
				list.push({ value: opt.value, label: opt.textContent, disabled: !!(grpDis || opt.disabled), group });
		};
		for (const ch of sel.children) {
			if (ch.tagName === 'OPTGROUP') for (const o of ch.children) pushOpt(o, ch.label || '', ch.disabled);
			else pushOpt(ch, '', false);
		}
		return list;
	}

	function enhanceNativeSelect(sel) {
		if (!sel || sel.tagName !== 'SELECT' || sel._mfSelectCtrl || sel.multiple
			|| sel.size > 1 || sel.dataset.mfNative === 'true' || !sel.parentNode) return;
		let syncing = false;
		const host = sel.parentElement?.classList.contains('cbi-select') ? sel.parentElement : null;
		const readVal = () => nativeValDesc?.get ? nativeValDesc.get.call(sel) : sel.value;
		const ctrl = createSelectInstance({
			options: readNativeOptions(sel), value: sel.value, disabled: sel.disabled,
			ariaLabel: sel.getAttribute('aria-label') || sel.getAttribute('title') || '',
			className: 'mf-select-cbi',
			onChange(val) {
				syncing = true;
				try {
					if (nativeValDesc?.set) nativeValDesc.set.call(sel, val); else sel.value = val;
					sel.dispatchEvent(new Event('input', { bubbles: true }));
					sel.dispatchEvent(new Event('change', { bubbles: true }));
				} finally { syncing = false; }
			}
		});
		sel._mfSelectCtrl = ctrl;
		sel.classList.add('mf-native-select-hidden');
		sel.tabIndex = -1;
		sel.setAttribute('aria-hidden', 'true');
		if (host) { host.classList.add('mf-select-host'); host.appendChild(ctrl.el); }
		else sel.parentNode.insertBefore(ctrl.el, sel.nextSibling);

		function syncFromNative() {
			if (syncing) return;
			const hidden = sel.hidden || sel.style.display === 'none' || sel.classList.contains('hidden');
			ctrl.el.style.display = hidden ? 'none' : '';
			ctrl.el.classList.toggle('is-invalid', sel.classList.contains('cbi-input-invalid'));
			ctrl.setDisabled(sel.disabled);
			ctrl.setOptions(readNativeOptions(sel), readVal());
		}
		for (const [prop, desc] of [['value', nativeValDesc], ['selectedIndex', nativeIdxDesc]]) {
			if (!desc?.get || !desc.set) continue;
			try {
				Object.defineProperty(sel, prop, {
					configurable: true,
					get() { return desc.get.call(this); },
					set(v) { desc.set.call(this, v); if (!syncing) ctrl.setValue(readVal()); }
				});
			} catch {}
		}
		sel.addEventListener('change', syncFromNative);
		sel.addEventListener('focus', () => { if (ctrl.el.style.display !== 'none') ctrl.trigger.focus(); });
		if (typeof MutationObserver === 'function') {
			const mo = new MutationObserver(syncFromNative);
			mo.observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'class', 'style', 'hidden'] });
			sel._mfSelectObserver = mo;
		}
		syncFromNative();
	}

	const api = { create: createSelectInstance, enhance: enhanceNativeSelect, closeAll: () => activeSelect?.close(false) };
	window.mfSelect = api;
	observeLuciContainers(c => {
		if (!c || c.nodeType !== 1) return;
		if (c.tagName === 'SELECT') enhanceNativeSelect(c);
		else c.querySelectorAll('select').forEach(enhanceNativeSelect);
	});
	return api;
}
