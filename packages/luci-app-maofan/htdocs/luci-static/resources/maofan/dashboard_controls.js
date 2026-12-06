'use strict';
'require baseclass';
'require maofan.dom as dom';

const { el, btn, add, svgNode } = dom;

function iconSvg(cls, d) {
	const svg = svgNode('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: cls });
	svg.appendChild(svgNode('path', { d }));
	return svg;
}

function create() {
	let fallbackScrollLocks = 0;
	let fallbackActiveSelect = null;

	function lockScroll() {
		if (window.mfScrollLock && typeof window.mfScrollLock.lock === 'function') return window.mfScrollLock.lock();
		if (++fallbackScrollLocks === 1) {
			const docEl = document.documentElement;
			docEl.style.setProperty('--mf-scrollbar-comp', `${Math.max(0, window.innerWidth - docEl.clientWidth)}px`);
			docEl.classList.add('mf-scroll-lock');
		}
	}

	function unlockScroll() {
		if (window.mfScrollLock && typeof window.mfScrollLock.unlock === 'function') return window.mfScrollLock.unlock();
		fallbackScrollLocks = Math.max(0, fallbackScrollLocks - 1);
		if (fallbackScrollLocks === 0) {
			const docEl = document.documentElement;
			docEl.classList.remove('mf-scroll-lock');
			docEl.style.removeProperty('--mf-scrollbar-comp');
		}
	}

	function closeSelects() {
		if (window.mfSelect && typeof window.mfSelect.closeAll === 'function') window.mfSelect.closeAll();
		if (fallbackActiveSelect) fallbackActiveSelect.close();
	}

	function createSelect(opts) {
		opts = opts || {};
		if (window.mfSelect && typeof window.mfSelect.create === 'function') return window.mfSelect.create(opts);

		let options = [], curVal = '', openState = false, disabled = !!opts.disabled;
		const wrap = el('div', 'mf-select' + (opts.className ? ` ${opts.className}` : ''));
		const valSpan = el('span', 'mf-select-value', '');
		const trigger = add(btn('mf-select-trigger', null, ev => {
			ev.preventDefault();
			ev.stopPropagation();
			if (openState) close(); else open();
		}, {
			role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': opts.ariaLabel
		}), [valSpan, iconSvg('mf-select-chevron', 'M6 9l6 6 6-6')]);
		wrap.appendChild(trigger);
		const menu = el('div', 'mf-select-menu', null, { role: 'listbox' });

		const norm = list => (list || []).map(it => Array.isArray(it)
			? { value: String(it[0] == null ? '' : it[0]), label: String(it[1] == null ? '' : it[1]), disabled: !!it[2] }
			: { value: String(it.value == null ? '' : it.value), label: String(it.label == null ? '' : it.label), disabled: !!it.disabled });
		const findIdx = v => options.findIndex(o => o.value === v);

		function updateTrigger() {
			const idx = findIdx(curVal);
			valSpan.textContent = idx !== -1 ? options[idx].label : (opts.placeholder || '请选择');
			trigger.disabled = disabled;
			wrap.classList.toggle('is-disabled', disabled);
		}

		const onDocDown = ev => { if (!wrap.contains(ev.target) && !menu.contains(ev.target)) close(); };

		function close() {
			if (!openState) return;
			openState = false;
			if (fallbackActiveSelect === ctrl) fallbackActiveSelect = null;
			wrap.classList.remove('is-open');
			menu.classList.remove('is-open');
			trigger.setAttribute('aria-expanded', 'false');
			document.removeEventListener('mousedown', onDocDown, true);
			setTimeout(() => { if (!openState && menu.parentNode) menu.parentNode.removeChild(menu); }, 150);
		}

		function open() {
			if (disabled || openState || !options.length) return;
			if (fallbackActiveSelect && fallbackActiveSelect !== ctrl) fallbackActiveSelect.close();
			openState = true;
			fallbackActiveSelect = ctrl;
			menu.replaceChildren();
			options.forEach(item => {
				const selected = item.value === curVal;
				const b = add(btn('mf-select-opt' + (selected ? ' is-selected' : ''), null, () => {
					const changed = item.value !== curVal;
					curVal = item.value;
					updateTrigger();
					close();
					if (changed) {
						if (typeof opts.onChange === 'function') opts.onChange(curVal, item);
						if (typeof ctrl.onchange === 'function') ctrl.onchange({ target: ctrl, value: curVal });
					}
				}, { role: 'option', 'aria-selected': String(selected), disabled: item.disabled }), [
					el('span', 'mf-select-opt-label', item.label),
					iconSvg('mf-select-check', 'M5 13l4 4L19 7')
				]);
				menu.appendChild(b);
			});
			document.body.appendChild(menu);
			const rect = trigger.getBoundingClientRect();
			menu.style.minWidth = `${rect.width}px`;
			menu.style.maxWidth = `${Math.min(window.innerWidth - 20, Math.max(rect.width, 400))}px`;
			menu.style.maxHeight = '260px';
			const mh = Math.min(menu.getBoundingClientRect().height, 260);
			const flip = (window.innerHeight - rect.bottom - 16) < mh && rect.top > (window.innerHeight - rect.bottom);
			menu.classList.toggle('is-up', flip);
			menu.style.top = `${Math.round(flip ? Math.max(10, rect.top - mh - 6) : rect.bottom + 6)}px`;
			menu.style.left = `${Math.round(Math.max(10, Math.min(rect.left, window.innerWidth - rect.width - 10)))}px`;
			wrap.classList.add('is-open');
			trigger.setAttribute('aria-expanded', 'true');
			requestAnimationFrame(() => { if (openState) menu.classList.add('is-open'); });
			document.addEventListener('mousedown', onDocDown, true);
		}

		const ctrl = {
			el: wrap, trigger, onchange: null, open, close,
			setOptions(list, nextVal) {
				options = norm(list);
				if (arguments.length >= 2) ctrl.value = nextVal;
				else if (findIdx(curVal) === -1) curVal = options.length ? options[0].value : '';
				updateTrigger();
			},
			setDisabled(f) { disabled = !!f; if (disabled) close(); updateTrigger(); }
		};
		Object.defineProperty(ctrl, 'value', {
			get: () => curVal,
			set: v => { const s = v == null ? '' : String(v); curVal = findIdx(s) !== -1 ? s : ''; updateTrigger(); }
		});
		options = norm(opts.options);
		if (opts.value != null) ctrl.value = opts.value;
		else if (options.length) curVal = options[0].value;
		updateTrigger();
		return ctrl;
	}

	return { lockScroll, unlockScroll, createSelect, closeSelects };
}

return baseclass.extend({ create });
