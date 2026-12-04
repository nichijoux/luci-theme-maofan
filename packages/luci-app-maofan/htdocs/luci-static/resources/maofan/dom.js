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

return baseclass.extend({
	el: el,
	add: add,
	setText: setText,
	svgNode: svgNode
});
