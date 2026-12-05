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

return baseclass.extend({
	el: el,
	add: add,
	setText: setText,
	svgNode: svgNode,
	dismissOnBackdrop: dismissOnBackdrop
});
