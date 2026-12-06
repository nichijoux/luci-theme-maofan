'use strict';
'require baseclass';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ATTR_RE = /^(?:aria-|data-|role$|tabindex$|readonly$)/;

function el(tag, cls, text, props) {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text != null) n.textContent = String(text);
	if (props) {
		for (const k of Object.keys(props)) {
			const v = props[k];
			if (v === undefined) continue;
			if (k === 'style') Object.assign(n.style, v);
			else if (ATTR_RE.test(k)) n.setAttribute(k, v);
			else n[k] = v;
		}
	}
	return n;
}

const btn = (cls, text, fn, props) => el('button', cls, text, Object.assign({ type: 'button', onclick: fn }, props));

function add(parent, children) {
	children.forEach(n => { if (n) parent.appendChild(n); });
	return parent;
}

function setText(node, value) {
	const text = value == null ? '—' : String(value);
	if (node.textContent !== text) node.textContent = text;
}

const show = (node, visible, display) => { node.style.display = visible ? (display || '') : 'none'; };

function svgNode(tag, attrs, text) {
	const n = document.createElementNS(SVG_NS, tag);
	if (attrs) Object.keys(attrs).forEach(k => n.setAttribute(k, attrs[k]));
	if (text != null) n.textContent = String(text);
	return n;
}

function dismissOnBackdrop(backdrop, panel, dismiss) {
	let pressed = false;
	const isOut = e => {
		if (e.target !== backdrop) return false;
		const b = panel.getBoundingClientRect();
		return e.clientX < b.left || e.clientX >= b.right || e.clientY < b.top || e.clientY >= b.bottom;
	};
	backdrop.addEventListener('pointerdown', e => { pressed = e.button === 0 && isOut(e); });
	backdrop.addEventListener('pointerup', e => { pressed = pressed && isOut(e); });
	backdrop.addEventListener('pointercancel', () => { pressed = false; });
	backdrop.addEventListener('click', e => {
		const ok = (!window.PointerEvent || pressed || e.detail === 0) && isOut(e);
		pressed = false;
		if (ok) dismiss();
	});
}

function overlay(host, cls, panelTag, panelCls, label, helpers, onClose, delay) {
	let openState = false;
	const backdrop = el('div', `mf-overlay-backdrop ${cls}`, null, { style: { display: 'none' } });
	const panel = el(panelTag, panelCls, null, { role: 'dialog', 'aria-modal': 'true', 'aria-label': label });
	const close = () => {
		if (!openState) return;
		openState = false;
		if (helpers && helpers.closeSelects) helpers.closeSelects();
		if (helpers && helpers.unlockScroll) helpers.unlockScroll();
		if (onClose) onClose();
		backdrop.classList.remove('is-open');
		setTimeout(() => { if (!openState) backdrop.style.display = 'none'; }, delay || 180);
	};
	const closeBtn = add(btn('mf-icon-btn', null, close, { 'aria-label': '关闭' }), [helpers.icon('close', 'mf-ico')]);
	host.appendChild(add(backdrop, [panel]));
	dismissOnBackdrop(backdrop, panel, close);
	return {
		backdrop, panel, closeBtn, close,
		open() {
			if (!openState) { openState = true; if (helpers && helpers.lockScroll) helpers.lockScroll(); }
			backdrop.style.display = 'flex';
			requestAnimationFrame(() => backdrop.classList.add('is-open'));
		},
		isOpen: () => openState
	};
}

function copyText(text, triggerEl) {
	const str = String(text || '');
	if (!str) return Promise.resolve(false);
	function fallback() {
		let ta = null;
		const active = document.activeElement;
		try {
			ta = el('textarea', '', null, {
				value: str, readonly: '',
				style: { position: 'fixed', top: '0', left: '-9999px', fontSize: '16px', opacity: '0' }
			});
			document.body.appendChild(ta);
			ta.focus({ preventScroll: true });
			ta.select();
			ta.setSelectionRange(0, str.length);
			return document.execCommand('copy');
		} catch (e) {
			return false;
		} finally {
			if (ta && ta.parentNode) ta.remove();
			if (active && typeof active.focus === 'function') active.focus({ preventScroll: true });
		}
	}
	const showCopied = ok => {
		if (ok && triggerEl) {
			triggerEl.classList.add('is-copied');
			clearTimeout(triggerEl._copyTimer);
			triggerEl._copyTimer = setTimeout(() => triggerEl.classList.remove('is-copied'), 1400);
		}
		return ok;
	};
	const clip = window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText;
	return (clip ? Promise.resolve().then(() => navigator.clipboard.writeText(str)).then(() => true, fallback)
		: Promise.resolve(fallback())).then(showCopied);
}

return baseclass.extend({ copyText, el, btn, add, setText, show, svgNode, dismissOnBackdrop, overlay });
