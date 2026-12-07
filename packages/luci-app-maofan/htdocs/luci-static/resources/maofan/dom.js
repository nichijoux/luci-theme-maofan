'use strict';
'require baseclass';

var SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, cls, text) {
	var n = document.createElement(tag);
	if (cls)
		n.className = cls;
	if (text != null)
		n.textContent = String(text);
	return n;
}

function add(parent, children) {
	children.forEach(function(n) {
		if (n)
			parent.appendChild(n);
	});
	return parent;
}

function setText(node, value) {
	var text = value == null ? '—' : String(value);
	if (node.textContent !== text)
		node.textContent = text;
}

function setTooltip(node, text, pos) {
	if (!node)
		return;
	var val = text == null ? '' : String(text).replace(/\r\n?/g, '\n').trim();
	if (typeof window !== 'undefined' && window.maofanTooltip && typeof window.maofanTooltip.set === 'function') {
		window.maofanTooltip.set(node, val, pos);
		return;
	}
	var hasGet = typeof node.getAttribute === 'function';
	var hasCheck = typeof node.hasAttribute === 'function';
	if (val) {
		if (!hasGet || node.getAttribute('data-mf-tooltip') !== val)
			node.setAttribute('data-mf-tooltip', val);
		if (pos && (!hasGet || node.getAttribute('data-mf-tooltip-pos') !== pos))
			node.setAttribute('data-mf-tooltip-pos', pos);
		else if (pos === '' && (!hasCheck || node.hasAttribute('data-mf-tooltip-pos')))
			node.removeAttribute('data-mf-tooltip-pos');
	} else {
		if (!hasCheck || node.hasAttribute('data-mf-tooltip'))
			node.removeAttribute('data-mf-tooltip');
		if ((pos === '' || pos === null) && (!hasCheck || node.hasAttribute('data-mf-tooltip-pos')))
			node.removeAttribute('data-mf-tooltip-pos');
	}
	if (!hasCheck || node.hasAttribute('title'))
		node.removeAttribute('title');
}

function svgNode(tag, attrs) {
	var n = document.createElementNS(SVG_NS, tag);
	Object.keys(attrs || {}).forEach(function(k) {
		n.setAttribute(k, attrs[k]);
	});
	return n;
}

function dismissOnBackdrop(backdrop, panel, dismiss) {
	var pressedOutside = false;

	function isOutside(event) {
		if (event.target !== backdrop)
			return false;
		var bounds = panel.getBoundingClientRect();
		return event.clientX < bounds.left || event.clientX >= bounds.right
			|| event.clientY < bounds.top || event.clientY >= bounds.bottom;
	}

	backdrop.addEventListener('pointerdown', function(event) {
		pressedOutside = event.button === 0 && isOutside(event);
	});
	backdrop.addEventListener('pointerup', function(event) {
		pressedOutside = pressedOutside && isOutside(event);
	});
	backdrop.addEventListener('pointercancel', function() {
		pressedOutside = false;
	});
	backdrop.addEventListener('click', function(event) {
		var close = (!window.PointerEvent || pressedOutside || event.detail === 0) && isOutside(event);
		pressedOutside = false;
		if (close)
			dismiss();
	});
}

function copyText(text, triggerEl) {
	var str = String(text || '');
	if (!str)
		return Promise.resolve(false);
	function fallbackCopy() {
		var ta = null;
		var active = document.activeElement;
		try {
			ta = document.createElement('textarea');
			ta.value = str;
			ta.setAttribute('readonly', '');
			ta.style.position = 'fixed';
			ta.style.top = '0';
			ta.style.left = '-9999px';
			ta.style.fontSize = '16px';
			ta.style.opacity = '0';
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
	function showCopied(ok) {
		if (ok && triggerEl) {
			triggerEl.classList.add('is-copied');
			clearTimeout(triggerEl._copyTimer);
			triggerEl._copyTimer = setTimeout(function() {
				triggerEl.classList.remove('is-copied');
			}, 1400);
		}
		return ok;
	}
	if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
		return Promise.resolve().then(function() {
			return navigator.clipboard.writeText(str);
		}).then(function() {
			return true;
		}).catch(function() {
			return fallbackCopy();
		}).then(showCopied);
	}
	return Promise.resolve(fallbackCopy()).then(showCopied);
}

return baseclass.extend({
	copyText: copyText,
	el: el,
	add: add,
	setText: setText,
	setTooltip: setTooltip,
	svgNode: svgNode,
	dismissOnBackdrop: dismissOnBackdrop
});
