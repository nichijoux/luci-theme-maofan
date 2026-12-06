/* Shared, dependency-free DOM and upload helpers. Loaded before theme modules. */
function normalizeText(value) {
	return String(value || '').replace(/\s+/g, ' ').trim();
}

function setAttrIfChanged(el, name, value) {
	value = String(value);
	if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function removeAttrIfPresent(el, name) {
	if (el.hasAttribute(name)) el.removeAttribute(name);
}

function syncAttr(el, name, value) {
	if (value == null || value === '' || value === false) removeAttrIfPresent(el, name);
	else setAttrIfChanged(el, name, value);
}

function setTextIfChanged(el, text) {
	if (el && el.textContent !== String(text)) el.textContent = String(text);
}

function mfEl(tag, cls, text, attrs, children) {
	const node = document.createElement(tag);
	if (cls) node.className = cls;
	if (text != null) node.textContent = text;
	if (attrs) {
		for (const [k, v] of Object.entries(attrs)) {
			if (v == null) continue;
			if (k === 'type' || k === 'title') node[k] = v;
			else node.setAttribute(k, String(v));
		}
	}
	if (children) children.forEach(c => { if (c) node.appendChild(c); });
	return node;
}

/* Animate the outer card so the native LuCI heading and table stay siblings. */
function setStatusCardCollapsed(card, heading, collapsed, animate) {
	const changed = (card.getAttribute('data-mf-collapsed') === '1') !== collapsed;
	const motion = changed && animate && typeof card.animate === 'function'
		&& !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
	const from = motion ? card.getBoundingClientRect().height : 0;
	if (card._mfCollapseAnimation && (changed || !animate)) {
		card._mfCollapseAnimation.cancel();
		card._mfCollapseAnimation = null;
		removeAttrIfPresent(card, 'data-mf-animating');
	}
	syncAttr(card, 'data-mf-collapsed', collapsed ? '1' : '');
	if (heading) {
		setAttrIfChanged(heading, 'aria-expanded', String(!collapsed));
		const content = heading.nextElementSibling;
		if (content) {
			if (collapsed && document.activeElement && content.contains(document.activeElement)) heading.focus();
			if (content.inert !== collapsed) content.inert = collapsed;
			syncAttr(content, 'aria-hidden', collapsed ? 'true' : '');
		}
	}
	if (!from) return;
	const to = card.getBoundingClientRect().height;
	if (from === to) return;
	setAttrIfChanged(card, 'data-mf-animating', '1');
	const animation = card.animate([
		{ height: `${from}px`, overflow: 'hidden', boxSizing: 'border-box' },
		{ height: `${to}px`, overflow: 'hidden', boxSizing: 'border-box' }
	], { duration: 180, easing: 'ease-out' });
	card._mfCollapseAnimation = animation;
	const clearAnimation = () => {
		if (card._mfCollapseAnimation !== animation) return;
		removeAttrIfPresent(card, 'data-mf-animating');
		card._mfCollapseAnimation = null;
	};
	animation.finished.then(clearAnimation, clearAnimation);
}

const LUCI_SVG_NS = 'http://www.w3.org/2000/svg';
const THEME_ICON_PATHS = {
	search: 'M7.2 12.2a5 5 0 1 1 0-10 5 5 0 0 1 0 10Zm6.8 1.8-3.1-3.1',
	chevron: 'M4 6.2 8 10.2 12 6.2',
	upload: ['M12 16V5', 'M7.5 9.5L12 5l4.5 4.5', 'M4 16.5v2A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5v-2'],
	document: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 14l2 2 4-4'],
	package: ['M12 2L3 7l9 5 9-5-9-5z', 'M3 12l9 5 9-5', 'M3 17l9 5 9-5']
};

function createSvgEl(tag, attrs) {
	const node = document.createElementNS ? document.createElementNS(LUCI_SVG_NS, tag) : document.createElement('span');
	for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
	return node;
}

/* Status icons default to 16px; upload icons supply their own 24px attributes. */
function createSvgIcon(paths, attrs) {
	const svg = createSvgEl('svg', attrs || { viewBox: '0 0 16 16', width: '14', height: '14', fill: 'none', 'aria-hidden': 'true' });
	for (const d of (typeof paths === 'string' ? [paths] : paths)) {
		svg.appendChild(createSvgEl('path', attrs ? { d } : {
			d, stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
		}));
	}
	return svg;
}

function formatFileSize(bytes) {
	if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
	return bytes < 1073741824 ? `${(bytes / 1048576).toFixed(2)} MB` : `${(bytes / 1073741824).toFixed(2)} GB`;
}

function normalizePath(path) {
	return String(path || '').replace(/\/+$/, '');
}

/* enter/leave return the current depth; reset clears a completed/cancelled drag. */
function createDragDepth() {
	let depth = 0;
	return { enter: () => ++depth, leave: () => (depth = Math.max(0, depth - 1)), reset: () => { depth = 0; } };
}
