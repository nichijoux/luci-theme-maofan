/* Shared, dependency-free DOM and upload helpers. Loaded before theme modules. */
function normalizeText(value) {
	return String(value || '').replace(/\s+/g, ' ').trim();
}

function setAttrIfChanged(el, name, value) {
	if (typeof el.setAttribute !== 'function')
		return;
	value = String(value);
	if (typeof el.getAttribute !== 'function' || el.getAttribute(name) !== value)
		el.setAttribute(name, value);
}

function removeAttrIfPresent(el, name) {
	if (typeof el.removeAttribute !== 'function')
		return;
	if (typeof el.hasAttribute !== 'function' || el.hasAttribute(name))
		el.removeAttribute(name);
}

function setTextIfChanged(el, text) {
	if (el && el.textContent !== String(text))
		el.textContent = String(text);
}

/* Animate the outer card so the native LuCI heading and table stay siblings. */
function setStatusCardCollapsed(card, heading, collapsed, animate) {
	var changed = (card.getAttribute('data-mf-collapsed') === '1') !== collapsed;
	var motion = changed && animate && typeof card.animate === 'function'
		&& !(typeof window !== 'undefined' && window.matchMedia
			&& window.matchMedia('(prefers-reduced-motion: reduce)').matches);
	var from = motion ? card.getBoundingClientRect().height : 0;
	if (card._mfCollapseAnimation && (changed || !animate)) {
		card._mfCollapseAnimation.cancel();
		card._mfCollapseAnimation = null;
		removeAttrIfPresent(card, 'data-mf-animating');
	}
	if (collapsed)
		setAttrIfChanged(card, 'data-mf-collapsed', '1');
	else
		removeAttrIfPresent(card, 'data-mf-collapsed');
	if (heading) {
		setAttrIfChanged(heading, 'aria-expanded', String(!collapsed));
		var content = heading.nextElementSibling;
		if (content) {
			if (collapsed && document.activeElement && content.contains(document.activeElement))
				heading.focus();
			if (content.inert !== collapsed)
				content.inert = collapsed;
			if (collapsed)
				setAttrIfChanged(content, 'aria-hidden', 'true');
			else
				removeAttrIfPresent(content, 'aria-hidden');
		}
	}
	if (!from)
		return;
	var to = card.getBoundingClientRect().height;
	if (from === to)
		return;
	setAttrIfChanged(card, 'data-mf-animating', '1');
	var animation = card.animate([
		{ height: from + 'px', overflow: 'hidden', boxSizing: 'border-box' },
		{ height: to + 'px', overflow: 'hidden', boxSizing: 'border-box' }
	], { duration: 180, easing: 'ease-out' });
	card._mfCollapseAnimation = animation;
	function clearAnimation() {
		if (card._mfCollapseAnimation !== animation)
			return;
		removeAttrIfPresent(card, 'data-mf-animating');
		card._mfCollapseAnimation = null;
	}
	if (animation.finished && typeof animation.finished.then === 'function') {
		animation.finished.then(clearAnimation, clearAnimation);
	} else {
		animation.onfinish = clearAnimation;
		animation.oncancel = clearAnimation;
	}
}

var LUCI_SVG_NS = 'http://www.w3.org/2000/svg';
var THEME_ICON_PATHS = {
	search: 'M7.2 12.2a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm6.8 1.8-3.1-3.1',
	chevron: 'M4 6.2 8 10.2 12 6.2',
	upload: ['M12 16V5', 'M7.5 9.5L12 5l4.5 4.5', 'M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2'],
	document: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 14l2 2 4-4'],
	package: ['M12 2L3 7l9 5 9-5-9-5z', 'M3 12l9 5 9-5', 'M3 17l9 5 9-5']
};

function createSvgEl(tag, attrs) {
	var node = document.createElementNS
		? document.createElementNS(LUCI_SVG_NS, tag)
		: document.createElement('span');
	Object.keys(attrs || {}).forEach(function(name) {
		node.setAttribute(name, attrs[name]);
	});
	return node;
}

/* Status icons default to 16px; upload icons supply their own 24px attributes. */
function createSvgIcon(paths, attrs) {
	var svg = createSvgEl('svg', attrs || {
		viewBox: '0 0 16 16', width: '14', height: '14', fill: 'none', 'aria-hidden': 'true'
	});
	(typeof paths === 'string' ? [paths] : paths).forEach(function(path) {
		var pathAttrs = { d: path };
		if (!attrs) {
			pathAttrs.stroke = 'currentColor';
			pathAttrs['stroke-width'] = '1.75';
			pathAttrs['stroke-linecap'] = 'round';
			pathAttrs['stroke-linejoin'] = 'round';
		}
		svg.appendChild(createSvgEl('path', pathAttrs));
	});
	return svg;
}

function formatFileSize(bytes) {
	if (bytes == null || !Number.isFinite(bytes) || bytes < 0)
		return '';
	if (bytes < 1024)
		return bytes + ' B';
	if (bytes < 1048576)
		return (bytes / 1024).toFixed(1) + ' KB';
	if (bytes < 1073741824)
		return (bytes / 1048576).toFixed(2) + ' MB';
	return (bytes / 1073741824).toFixed(2) + ' GB';
}

function normalizePath(path) {
	return String(path || '').replace(/\/+$/, '');
}

/* enter/leave return the current depth; reset clears a completed/cancelled drag. */
function createDragDepth() {
	var depth = 0;
	return {
		enter: function() { return ++depth; },
		leave: function() { depth = Math.max(0, depth - 1); return depth; },
		reset: function() { depth = 0; }
	};
}

function setTooltip(el, text, pos) {
	if (!el || el.nodeType !== 1)
		return;
	if (typeof window !== 'undefined' && window.maofanTooltip && typeof window.maofanTooltip.set === 'function') {
		window.maofanTooltip.set(el, text, pos);
		return;
	}
	var clean = text == null ? '' : String(text).replace(/\r\n?/g, '\n').trim();
	if (clean) {
		setAttrIfChanged(el, 'data-mf-tooltip', clean);
		if (pos)
			setAttrIfChanged(el, 'data-mf-tooltip-pos', pos);
		else if (pos === '')
			removeAttrIfPresent(el, 'data-mf-tooltip-pos');
	} else {
		removeAttrIfPresent(el, 'data-mf-tooltip');
		if (pos === '' || pos === null)
			removeAttrIfPresent(el, 'data-mf-tooltip-pos');
	}
	removeAttrIfPresent(el, 'title');
}
