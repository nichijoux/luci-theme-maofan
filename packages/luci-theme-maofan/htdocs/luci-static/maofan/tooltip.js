/* Maofan Unified Tooltip Component
 * Single floating top-layer tooltip supporting declarative data-mf-tooltip
 * attributes, programmatic window.maofanTooltip.set(), keyboard focus,
 * viewport auto-flipping, arrow anchoring, and progressive native [title] upgrade.
 */
(function() {
	'use strict';

	if (typeof window === 'undefined' || typeof document === 'undefined')
		return;
	if (window.maofanTooltip && window.maofanTooltip._mounted)
		return;

	var TOOLTIP_ID = 'mf-tooltip';
	var OPEN_DELAY = 220;
	var WARM_DELAY = 45;
	var WARM_WINDOW = 280;
	var HIDE_MS = 110;
	var VIEWPORT_PAD = 10;
	var ARROW_GAP = 9;
	var ARROW_EDGE_PAD = 13;
	var SKIP_TAGS = {
		HTML: 1, HEAD: 1, BODY: 1, STYLE: 1, LINK: 1,
		META: 1, SCRIPT: 1, IFRAME: 1, SVG: 1, TITLE: 1
	};

	var tipEl = null;
	var tipTextEl = null;
	var supportsPopover = false;
	var activeTarget = null;
	var pendingTarget = null;
	var suppressedTarget = null;
	var describedTarget = null;
	var showTimer = null;
	var hideTimer = null;
	var lastClosedAt = 0;
	var lastInteraction = 'mouse';

	function normalizeTooltipText(value) {
		if (value == null)
			return '';
		var lines = String(value).replace(/\r\n?/g, '\n').split('\n');
		var out = [];
		for (var i = 0; i < lines.length; i++) {
			var line = lines[i].replace(/[ \t]+/g, ' ').trim();
			if (line)
				out.push(line);
		}
		return out.join('\n');
	}

	function ensureTipEl() {
		if (tipEl && tipTextEl)
			return tipEl;
		var existing = document.getElementById(TOOLTIP_ID);
		if (existing) {
			tipEl = existing;
			tipTextEl = existing.querySelector('.mf-tooltip-text') || existing;
			supportsPopover = typeof tipEl.showPopover === 'function' && typeof tipEl.hidePopover === 'function';
			return tipEl;
		}
		tipEl = document.createElement('div');
		tipEl.id = TOOLTIP_ID;
		tipEl.className = 'mf-tooltip';
		tipEl.setAttribute('role', 'tooltip');
		tipEl.setAttribute('aria-hidden', 'true');
		supportsPopover = typeof tipEl.showPopover === 'function' && typeof tipEl.hidePopover === 'function';
		if (supportsPopover)
			tipEl.setAttribute('popover', 'manual');

		tipTextEl = document.createElement('span');
		tipTextEl.className = 'mf-tooltip-text';
		tipEl.appendChild(tipTextEl);
		if (document.body)
			document.body.appendChild(tipEl);
		return tipEl;
	}

	function mountHostFor(target) {
		var el = ensureTipEl();
		if (!document.body)
			return el;
		if (supportsPopover) {
			if (!el.isConnected)
				document.body.appendChild(el);
			return el;
		}
		var dialog = target && target.closest ? target.closest('dialog[open]') : null;
		var host = dialog || document.body;
		if (el.parentNode !== host)
			host.appendChild(el);
		return el;
	}

	function isConditionMet(el) {
		var when = el.getAttribute('data-mf-tooltip-when');
		if (!when)
			return true;
		if (when === 'collapsed-nav') {
			var root = document.documentElement;
			return root.getAttribute('data-sidebar') === 'collapsed'
				&& root.getAttribute('data-nav') !== 'top'
				&& window.innerWidth > 800;
		}
		if (when === 'overflow') {
			if (el.scrollWidth > el.clientWidth + 1)
				return true;
			var child = el.firstElementChild;
			return Boolean(child && child.scrollWidth > child.clientWidth + 1);
		}
		return true;
	}

	function isEligibleNativeTitle(el) {
		if (!el || el.nodeType !== 1)
			return false;
		if (SKIP_TAGS[el.tagName])
			return false;
		if (el.classList && el.classList.contains('cbi-progressbar'))
			return false;
		if (el.hasAttribute('data-mf-tooltip-ignore'))
			return false;
		if (el.namespaceURI === 'http://www.w3.org/2000/svg')
			return false;
		return true;
	}

	function readTooltipText(el) {
		if (!el || el.nodeType !== 1)
			return '';
		if (el.hasAttribute('data-mf-tooltip')) {
			if (!isConditionMet(el))
				return '';
			return normalizeTooltipText(el.getAttribute('data-mf-tooltip'));
		}
		if (el._mfSavedTitle != null)
			return normalizeTooltipText(el._mfSavedTitle);
		if (isEligibleNativeTitle(el) && el.hasAttribute('title'))
			return normalizeTooltipText(el.getAttribute('title'));
		return '';
	}

	function findTrigger(node) {
		var cur = node && node.nodeType === 1 ? node : (node && node.parentElement);
		while (cur && cur.nodeType === 1) {
			if (cur === tipEl)
				return null;
			if (cur.hasAttribute('data-mf-tooltip')) {
				if (readTooltipText(cur))
					return cur;
			} else if (cur._mfSavedTitle != null && readTooltipText(cur)) {
				return cur;
			} else if (cur.hasAttribute('title') && isEligibleNativeTitle(cur) && readTooltipText(cur)) {
				return cur;
			}
			cur = cur.parentElement;
		}
		return null;
	}

	function restoreNativeTitle() {
		if (!suppressedTarget)
			return;
		var target = suppressedTarget;
		suppressedTarget = null;
		if (target._mfSavedTitle != null) {
			if (!target.hasAttribute('title') && !target.hasAttribute('data-mf-tooltip'))
				target.setAttribute('title', target._mfSavedTitle);
			delete target._mfSavedTitle;
		}
	}

	function suppressNativeTitle(el) {
		if (suppressedTarget && suppressedTarget !== el)
			restoreNativeTitle();
		if (!el || el.hasAttribute('data-mf-tooltip') || !isEligibleNativeTitle(el))
			return;
		if (el.hasAttribute('title')) {
			el._mfSavedTitle = el.getAttribute('title');
			el.removeAttribute('title');
			suppressedTarget = el;
		}
	}

	function clearDescribedBy() {
		if (!describedTarget)
			return;
		if (describedTarget.getAttribute('aria-describedby') === TOOLTIP_ID)
			describedTarget.removeAttribute('aria-describedby');
		describedTarget = null;
	}

	function attachDescribedBy(el) {
		clearDescribedBy();
		if (!el || el.hasAttribute('aria-describedby'))
			return;
		el.setAttribute('aria-describedby', TOOLTIP_ID);
		describedTarget = el;
	}

	function clamp(val, min, max) {
		return Math.max(min, Math.min(max, val));
	}

	function computePlacement(rect, tipW, tipH, preferred, vw, vh) {
		var pos = preferred || 'top';
		var fitsTop = rect.top - tipH - ARROW_GAP >= VIEWPORT_PAD;
		var fitsBottom = rect.bottom + tipH + ARROW_GAP <= vh - VIEWPORT_PAD;
		var fitsRight = rect.right + tipW + ARROW_GAP <= vw - VIEWPORT_PAD;
		var fitsLeft = rect.left - tipW - ARROW_GAP >= VIEWPORT_PAD;

		if (pos === 'top' && !fitsTop && fitsBottom)
			pos = 'bottom';
		else if (pos === 'bottom' && !fitsBottom && fitsTop)
			pos = 'top';
		else if (pos === 'right' && !fitsRight)
			pos = fitsLeft ? 'left' : (fitsTop ? 'top' : 'bottom');
		else if (pos === 'left' && !fitsLeft)
			pos = fitsRight ? 'right' : (fitsTop ? 'top' : 'bottom');

		var left = 0;
		var top = 0;
		var arrowX = tipW / 2;
		var arrowY = tipH / 2;
		var cx = rect.left + rect.width / 2;
		var cy = rect.top + rect.height / 2;

		if (pos === 'top' || pos === 'bottom') {
			left = clamp(cx - tipW / 2, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vw - tipW - VIEWPORT_PAD));
			top = pos === 'top' ? (rect.top - tipH - ARROW_GAP) : (rect.bottom + ARROW_GAP);
			top = clamp(top, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vh - tipH - VIEWPORT_PAD));
			arrowX = clamp(cx - left, ARROW_EDGE_PAD, Math.max(ARROW_EDGE_PAD, tipW - ARROW_EDGE_PAD));
		} else {
			top = clamp(cy - tipH / 2, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vh - tipH - VIEWPORT_PAD));
			left = pos === 'right' ? (rect.right + ARROW_GAP) : (rect.left - tipW - ARROW_GAP);
			left = clamp(left, VIEWPORT_PAD, Math.max(VIEWPORT_PAD, vw - tipW - VIEWPORT_PAD));
			arrowY = clamp(cy - top, ARROW_EDGE_PAD, Math.max(ARROW_EDGE_PAD, tipH - ARROW_EDGE_PAD));
		}

		return {
			pos: pos,
			left: Math.round(left),
			top: Math.round(top),
			arrowX: Math.round(arrowX),
			arrowY: Math.round(arrowY)
		};
	}

	function positionTooltip(target) {
		if (!tipEl || !target || !target.isConnected)
			return false;
		var rect = target.getBoundingClientRect();
		if (!rect || (rect.width === 0 && rect.height === 0))
			return false;

		var vw = window.innerWidth || document.documentElement.clientWidth || 0;
		var vh = window.innerHeight || document.documentElement.clientHeight || 0;
		var preferred = target.getAttribute('data-mf-tooltip-pos') || 'top';
		var tipW = tipEl.offsetWidth;
		var tipH = tipEl.offsetHeight;
		var layout = computePlacement(rect, tipW, tipH, preferred, vw, vh);

		tipEl.setAttribute('data-pos', layout.pos);
		tipEl.style.left = layout.left + 'px';
		tipEl.style.top = layout.top + 'px';
		tipEl.style.setProperty('--mf-tip-arrow-x', layout.arrowX + 'px');
		tipEl.style.setProperty('--mf-tip-arrow-y', layout.arrowY + 'px');
		return true;
	}

	function cancelTimers() {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
	}

	function closePopoverIfOpen() {
		if (!tipEl || !supportsPopover)
			return;
		try {
			if (tipEl.matches(':popover-open'))
				tipEl.hidePopover();
		} catch (e) {}
	}

	function hide(immediate) {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		pendingTarget = null;
		var hadActive = activeTarget !== null;
		activeTarget = null;
		clearDescribedBy();
		restoreNativeTitle();

		if (!tipEl)
			return;
		if (hadActive)
			lastClosedAt = Date.now();
		tipEl.classList.remove('is-open');
		tipEl.setAttribute('aria-hidden', 'true');

		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
		if (immediate) {
			closePopoverIfOpen();
		} else if (supportsPopover) {
			hideTimer = setTimeout(function() {
				hideTimer = null;
				if (!activeTarget)
					closePopoverIfOpen();
			}, HIDE_MS);
		}
	}

	function show(target) {
		if (!target || !target.isConnected) {
			hide(true);
			return;
		}
		var text = readTooltipText(target);
		if (!text) {
			hide(true);
			return;
		}

		cancelTimers();
		suppressNativeTitle(target);
		mountHostFor(target);
		activeTarget = target;
		pendingTarget = null;

		if (tipTextEl.textContent !== text)
			tipTextEl.textContent = text;

		if (supportsPopover) {
			try {
				if (!tipEl.matches(':popover-open'))
					tipEl.showPopover();
			} catch (e) {}
		}

		if (!positionTooltip(target)) {
			hide(true);
			return;
		}

		tipEl.setAttribute('aria-hidden', 'false');
		attachDescribedBy(target);
		tipEl.classList.add('is-open');
	}

	function scheduleShow(target, delay) {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		pendingTarget = target;
		if (!delay) {
			show(target);
			return;
		}
		showTimer = setTimeout(function() {
			showTimer = null;
			if (pendingTarget === target)
				show(target);
		}, delay);
	}

	function set(el, text, pos) {
		if (!el || el.nodeType !== 1)
			return;
		var clean = normalizeTooltipText(text);
		if (clean) {
			if (el.getAttribute('data-mf-tooltip') !== clean)
				el.setAttribute('data-mf-tooltip', clean);
			if (pos) {
				if (el.getAttribute('data-mf-tooltip-pos') !== pos)
					el.setAttribute('data-mf-tooltip-pos', pos);
			} else if (el.hasAttribute('data-mf-tooltip-pos') && pos === '') {
				el.removeAttribute('data-mf-tooltip-pos');
			}
		} else {
			el.removeAttribute('data-mf-tooltip');
			if (pos === '' || pos === null)
				el.removeAttribute('data-mf-tooltip-pos');
		}
		if (el.hasAttribute('title'))
			el.removeAttribute('title');
		if (el._mfSavedTitle != null)
			delete el._mfSavedTitle;

		if (activeTarget === el) {
			if (!clean)
				hide(true);
			else
				show(el);
		}
	}

	function clear(el) {
		set(el, '', '');
	}

	function refresh() {
		if (activeTarget) {
			if (!activeTarget.isConnected || !readTooltipText(activeTarget))
				hide(true);
			else
				positionTooltip(activeTarget);
		}
	}

	function onPointerOver(e) {
		if (e.pointerType === 'touch')
			return;
		lastInteraction = 'mouse';
		var target = findTrigger(e.target);
		if (!target) {
			if (activeTarget || pendingTarget)
				hide(false);
			return;
		}
		if (target === activeTarget || target === pendingTarget)
			return;
		suppressNativeTitle(target);
		var warm = activeTarget !== null || (Date.now() - lastClosedAt) < WARM_WINDOW;
		scheduleShow(target, warm ? WARM_DELAY : OPEN_DELAY);
	}

	function onPointerOut(e) {
		if (e.pointerType === 'touch')
			return;
		var current = activeTarget || pendingTarget || suppressedTarget;
		if (!current)
			return;
		var next = e.relatedTarget;
		if (next && current.contains(next))
			return;
		var nextTrigger = next ? findTrigger(next) : null;
		if (nextTrigger && nextTrigger === current)
			return;
		hide(false);
	}

	function onFocusIn(e) {
		var target = findTrigger(e.target);
		if (!target)
			return;
		var focusVisible = false;
		try {
			focusVisible = Boolean(target.matches && target.matches(':focus-visible'));
		} catch (err) {
			focusVisible = false;
		}
		if (lastInteraction !== 'keyboard' && !focusVisible)
			return;
		show(target);
	}

	function onFocusOut(e) {
		if (!activeTarget && !pendingTarget)
			return;
		var next = e.relatedTarget;
		if (activeTarget && next && activeTarget.contains(next))
			return;
		hide(true);
	}

	function onKeyDown(e) {
		if (e.key === 'Escape' && (activeTarget || pendingTarget)) {
			hide(true);
			return;
		}
		if (e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown'
			|| e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End')
			lastInteraction = 'keyboard';
	}

	function onDismiss() {
		if (activeTarget || pendingTarget || suppressedTarget)
			hide(true);
	}

	function mount() {
		document.addEventListener('pointerover', onPointerOver, true);
		document.addEventListener('pointerout', onPointerOut, true);
		document.addEventListener('pointerdown', onDismiss, true);
		document.addEventListener('focusin', onFocusIn, true);
		document.addEventListener('focusout', onFocusOut, true);
		document.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('scroll', onDismiss, true);
		window.addEventListener('resize', onDismiss, false);
		window.addEventListener('blur', onDismiss, false);
		document.addEventListener('visibilitychange', onDismiss, false);
	}

	mount();

	window.maofanTooltip = {
		_mounted: true,
		set: set,
		clear: clear,
		show: show,
		hide: hide,
		refresh: refresh,
		getText: readTooltipText
	};
})();
