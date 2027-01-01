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

function scrollToSection(node) {
	if (node && typeof node.scrollIntoView === 'function') {
		var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		node.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
	}
}

function setPressed(button, active) {
	button.classList.toggle('is-active', active);
	var value = String(active);
	if (button.getAttribute('aria-pressed') !== value)
		button.setAttribute('aria-pressed', value);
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

function toast(opts) {
	opts = opts || {};
	if (typeof window !== 'undefined' && window.mfToast && typeof window.mfToast.show === 'function')
		return window.mfToast.show(opts);
	if (typeof document === 'undefined' || !document.body)
		return { id: '', dismiss: function() {} };
	var stack = document.getElementById('mf-local-toast-stack');
	if (!stack) {
		stack = el('div', 'mf-toast-stack');
		stack.id = 'mf-local-toast-stack';
		stack.setAttribute('aria-live', 'polite');
		document.body.appendChild(stack);
	}
	var card = el('div', 'mf-toast is-open tone-' + (opts.tone || 'info'));
	card.setAttribute('role', (opts.tone === 'danger' || opts.tone === 'warn') ? 'alert' : 'status');
	var msg = el('div', 'mf-toast-msg', opts.message || '');
	var body = add(el('div', 'mf-toast-body'), [msg, opts.detail ? el('div', 'mf-toast-detail', opts.detail) : null]);
	var actions = el('div', 'mf-toast-actions');
	var closed = false;
	var timer = null;
	function dismiss(reason) {
		if (closed) return;
		closed = true;
		clearTimeout(timer);
		if (reason === 'cancel' && typeof opts.onCancel === 'function')
			opts.onCancel();
		if (card.parentNode) card.remove();
	}
	if (opts.actionLabel && typeof opts.onAction === 'function') {
		var aBtn = el('button', 'mf-toast-btn mf-toast-btn-primary', opts.actionLabel);
		aBtn.type = 'button';
		aBtn.onclick = function() { var fn = opts.onAction; dismiss('action'); fn(); };
		actions.appendChild(aBtn);
	}
	if (opts.secondaryLabel && typeof opts.onSecondary === 'function') {
		var sBtn = el('button', 'mf-toast-btn', opts.secondaryLabel);
		sBtn.type = 'button';
		sBtn.onclick = function() { var fn = opts.onSecondary; dismiss('secondary'); fn(); };
		actions.appendChild(sBtn);
	}
	var closeBtn = el('button', 'mf-toast-close', '×');
	closeBtn.type = 'button';
	closeBtn.setAttribute('aria-label', opts.countdownSec > 0 ? '取消操作' : '关闭提示');
	closeBtn.onclick = function() { dismiss(opts.countdownSec > 0 ? 'cancel' : 'close'); };
	actions.appendChild(closeBtn);
	add(card, [body, actions]);
	stack.appendChild(card);
	var ms = Number(opts.countdownSec) > 0
		? Math.ceil(Number(opts.countdownSec)) * 1000
		: (opts.duration != null ? Number(opts.duration) : (opts.actionLabel ? 6000 : 4000));
	if (ms > 0) {
		timer = setTimeout(function() {
			if (closed) return;
			if (Number(opts.countdownSec) > 0 && typeof opts.onComplete === 'function') {
				var done = opts.onComplete;
				dismiss('complete');
				done();
			} else {
				dismiss('timeout');
			}
		}, ms);
	}
	return { id: opts.id || '', dismiss: dismiss };
}

// LuCI may attach the root after render() returns. Once mounted, watch only
// the ancestor chain so chart and table updates cannot trigger this observer.
function mountDashboard(root, version, cleanup) {
	var css = document.getElementById('maofan-dashboard-css');
	if (!css) {
		css = el('link');
		css.id = 'maofan-dashboard-css';
		css.rel = 'stylesheet';
		css.href = (typeof L !== 'undefined' ? L.resource() : '/resources') + '/maofan/dashboard.css?v=' + version;
		document.head.appendChild(css);
	}
	css._maofanUsers = (css._maofanUsers || 0) + 1;
	root.classList.add('mf-dashboard');
	var mounted = false;
	var observer = new MutationObserver(watch);
	function watch(records) {
		if (!root.isConnected) {
			if (mounted || records && records.some(function(record) {
				return Array.from(record.removedNodes).some(function(node) { return node.contains(root); });
			})) cleanup();
			else observer.observe(document.body, { childList: true, subtree: true });
			return;
		}
		mounted = true;
		observer.disconnect();
		for (var node = root.parentNode; node; node = node.parentNode)
			observer.observe(node, { childList: true });
	}
	watch();
	return function() {
		observer.disconnect();
		if (--css._maofanUsers === 0) css.remove();
	};
}

return baseclass.extend({
	mountDashboard: mountDashboard,
	copyText: copyText,
	toast: toast,
	el: el,
	add: add,
	setText: setText,
	setPressed: setPressed,
	scrollToSection: scrollToSection,
	setTooltip: setTooltip,
	svgNode: svgNode,
	dismissOnBackdrop: dismissOnBackdrop
});
