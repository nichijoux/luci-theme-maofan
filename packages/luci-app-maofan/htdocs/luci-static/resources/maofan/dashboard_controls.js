'use strict';
'require baseclass';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var svgNode = dom.svgNode;

function create() {
	var fallbackScrollLocks = 0;

	function lockPageScroll() {
		if (window.mfScrollLock && typeof window.mfScrollLock.lock === 'function') {
			window.mfScrollLock.lock();
			return;
		}
		fallbackScrollLocks++;
		if (fallbackScrollLocks === 1) {
			var docEl = document.documentElement;
			var sbw = Math.max(0, window.innerWidth - docEl.clientWidth);
			docEl.style.setProperty('--mf-scrollbar-comp', sbw + 'px');
			docEl.classList.add('mf-scroll-lock');
		}
	}

	function unlockPageScroll() {
		if (window.mfScrollLock && typeof window.mfScrollLock.unlock === 'function') {
			window.mfScrollLock.unlock();
			return;
		}
		fallbackScrollLocks = Math.max(0, fallbackScrollLocks - 1);
		if (fallbackScrollLocks === 0) {
			var docEl = document.documentElement;
			docEl.classList.remove('mf-scroll-lock');
			docEl.style.removeProperty('--mf-scrollbar-comp');
		}
	}

	var fallbackActiveSelect = null;

	function closeAllSelects() {
		if (window.mfSelect && typeof window.mfSelect.closeAll === 'function')
			window.mfSelect.closeAll();
		if (fallbackActiveSelect)
			fallbackActiveSelect.close();
	}

	function createCustomSelect(opts) {
		opts = opts || {};
		if (window.mfSelect && typeof window.mfSelect.create === 'function')
			return window.mfSelect.create(opts);

		// Standalone custom select fallback (zero native <select>/<option>) when outside Maofan theme
		var options = [];
		var curVal = '';
		var openState = false;
		var disabled = !!opts.disabled;
		var wrap = el('div', 'mf-select' + (opts.className ? (' ' + opts.className) : ''));
		var trigger = el('button', 'mf-select-trigger');
		trigger.type = 'button';
		trigger.setAttribute('role', 'combobox');
		trigger.setAttribute('aria-haspopup', 'listbox');
		trigger.setAttribute('aria-expanded', 'false');
		if (opts.ariaLabel)
			trigger.setAttribute('aria-label', opts.ariaLabel);
		var valSpan = el('span', 'mf-select-value', '');
		var chev = svgNode('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'mf-select-chevron' });
		chev.appendChild(svgNode('path', { d: 'M6 9l6 6 6-6' }));
		add(trigger, [valSpan, chev]);
		wrap.appendChild(trigger);

		var menu = el('div', 'mf-select-menu');
		menu.setAttribute('role', 'listbox');

		function norm(list) {
			return (list || []).map(function(it) {
				return Array.isArray(it)
					? { value: String(it[0] == null ? '' : it[0]), label: String(it[1] == null ? '' : it[1]), disabled: !!it[2] }
					: { value: String(it.value == null ? '' : it.value), label: String(it.label == null ? '' : it.label), disabled: !!it.disabled };
			});
		}

		function findIdx(v) {
			for (var i = 0; i < options.length; i++) {
				if (options[i].value === v)
					return i;
			}
			return -1;
		}

		function updateTrigger() {
			var idx = findIdx(curVal);
			valSpan.textContent = idx !== -1 ? options[idx].label : (opts.placeholder || '请选择');
			trigger.disabled = disabled;
			wrap.classList.toggle('is-disabled', disabled);
		}

		function close() {
			if (!openState)
				return;
			openState = false;
			if (fallbackActiveSelect === ctrl)
				fallbackActiveSelect = null;
			wrap.classList.remove('is-open');
			menu.classList.remove('is-open');
			trigger.setAttribute('aria-expanded', 'false');
			document.removeEventListener('mousedown', onDocDown, true);
			setTimeout(function() {
				if (!openState && menu.parentNode)
					menu.parentNode.removeChild(menu);
			}, 150);
		}

		function onDocDown(ev) {
			if (!wrap.contains(ev.target) && !menu.contains(ev.target))
				close();
		}

		function open() {
			if (disabled || openState || !options.length)
				return;
			if (fallbackActiveSelect && fallbackActiveSelect !== ctrl)
				fallbackActiveSelect.close();
			openState = true;
			fallbackActiveSelect = ctrl;
			menu.replaceChildren();
			options.forEach(function(item) {
				var b = el('button', 'mf-select-opt' + (item.value === curVal ? ' is-selected' : ''));
				b.type = 'button';
				b.setAttribute('role', 'option');
				b.setAttribute('aria-selected', String(item.value === curVal));
				b.disabled = item.disabled;
				var chk = svgNode('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', class: 'mf-select-check' });
				chk.appendChild(svgNode('path', { d: 'M5 13l4 4L19 7' }));
				add(b, [el('span', 'mf-select-opt-label', item.label), chk]);
				b.onclick = function() {
					var changed = item.value !== curVal;
					curVal = item.value;
					updateTrigger();
					close();
					if (changed) {
						if (typeof opts.onChange === 'function')
							opts.onChange(curVal, item);
						if (typeof ctrl.onchange === 'function')
							ctrl.onchange({ target: ctrl, value: curVal });
					}
				};
				menu.appendChild(b);
			});
			document.body.appendChild(menu);
			var rect = trigger.getBoundingClientRect();
			menu.style.minWidth = rect.width + 'px';
			menu.style.maxWidth = Math.min(window.innerWidth - 20, Math.max(rect.width, 400)) + 'px';
			menu.style.maxHeight = '260px';
			var mh = Math.min(menu.getBoundingClientRect().height, 260);
			var flip = (window.innerHeight - rect.bottom - 16) < mh && rect.top > (window.innerHeight - rect.bottom);
			menu.classList.toggle('is-up', flip);
			menu.style.top = Math.round(flip ? Math.max(10, rect.top - mh - 6) : (rect.bottom + 6)) + 'px';
			menu.style.left = Math.round(Math.max(10, Math.min(rect.left, window.innerWidth - rect.width - 10))) + 'px';
			wrap.classList.add('is-open');
			trigger.setAttribute('aria-expanded', 'true');
			requestAnimationFrame(function() { if (openState) menu.classList.add('is-open'); });
			document.addEventListener('mousedown', onDocDown, true);
		}

		trigger.onclick = function(ev) {
			ev.preventDefault();
			ev.stopPropagation();
			if (openState) close(); else open();
		};

		var ctrl = {
			el: wrap,
			trigger: trigger,
			onchange: null,
			open: open,
			close: close,
			setOptions: function(list, nextVal) {
				options = norm(list);
				if (arguments.length >= 2)
					ctrl.value = nextVal;
				else if (findIdx(curVal) === -1)
					curVal = options.length ? options[0].value : '';
				updateTrigger();
			},
			setDisabled: function(f) {
				disabled = !!f;
				if (disabled) close();
				updateTrigger();
			}
		};
		Object.defineProperty(ctrl, 'value', {
			get: function() { return curVal; },
			set: function(v) {
				var s = v == null ? '' : String(v);
				curVal = findIdx(s) !== -1 ? s : '';
				updateTrigger();
			}
		});
		options = norm(opts.options);
		if (opts.value != null)
			ctrl.value = opts.value;
		else if (options.length)
			curVal = options[0].value;
		updateTrigger();
		return ctrl;
	}

	return {
		lockScroll: lockPageScroll,
		unlockScroll: unlockPageScroll,
		createSelect: createCustomSelect,
		closeSelects: closeAllSelects
	};
}

return baseclass.extend({ create: create });
