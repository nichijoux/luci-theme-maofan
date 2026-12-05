/* Shared, dependency-free DOM and upload helpers. Loaded before theme modules. */
function normalizeText(value) {
	return String(value || '').replace(/\s+/g, ' ').trim();
}

function setAttrIfChanged(el, name, value) {
	value = String(value);
	if (el.getAttribute(name) !== value)
		el.setAttribute(name, value);
}

function removeAttrIfPresent(el, name) {
	if (el.hasAttribute(name))
		el.removeAttribute(name);
}

function setTextIfChanged(el, text) {
	if (el && el.textContent !== String(text))
		el.textContent = String(text);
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
