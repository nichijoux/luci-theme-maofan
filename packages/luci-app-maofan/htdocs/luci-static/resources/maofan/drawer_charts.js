'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.core as core';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var svgNode = dom.svgNode;

function createMiniAreaChart(history) {
	var W = 388, H = 96, X0 = 8, X1 = 380, Y0 = 10, Y1 = 86;
	var svg = svgNode('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '设备近期流量趋势', class: 'mf-drawer-chart-svg' });

	var defs = svgNode('defs');
	var gD = svgNode('linearGradient', { id: 'mf-dev-gd', x1: '0', y1: '0', x2: '0', y2: '1' });
	gD.appendChild(svgNode('stop', { offset: '0%', 'stop-color': 'var(--mf-down)', 'stop-opacity': '0.28' }));
	gD.appendChild(svgNode('stop', { offset: '100%', 'stop-color': 'var(--mf-down)', 'stop-opacity': '0.01' }));
	var gU = svgNode('linearGradient', { id: 'mf-dev-gu', x1: '0', y1: '0', x2: '0', y2: '1' });
	gU.appendChild(svgNode('stop', { offset: '0%', 'stop-color': 'var(--mf-up)', 'stop-opacity': '0.18' }));
	gU.appendChild(svgNode('stop', { offset: '100%', 'stop-color': 'var(--mf-up)', 'stop-opacity': '0.01' }));
	defs.appendChild(gD);
	defs.appendChild(gU);
	svg.appendChild(defs);

	for (var i = 0; i < 3; i++) {
		var gy = Y0 + (i / 2) * (Y1 - Y0);
		svg.appendChild(svgNode('line', {
			x1: X0, x2: X1, y1: gy.toFixed(1), y2: gy.toFixed(1),
			stroke: 'var(--mf-border)', 'stroke-dasharray': i === 2 ? '' : '3,3', 'stroke-width': 1
		}));
	}

	var pts = (history || []).filter(function(p) { return Array.isArray(p) && p.length >= 2; });
	if (pts.length < 2) {
		var empty = svgNode('text', { x: W / 2, y: 52, 'font-size': 11, 'text-anchor': 'middle', fill: 'var(--mf-muted)' });
		empty.textContent = '趋势数据积累中…';
		svg.appendChild(empty);
		return svg;
	}

	var max = 1;
	pts.forEach(function(p) {
		if (p[0] > max) max = p[0];
		if (p[1] > max) max = p[1];
	});

	[0, 1].forEach(function(idx) {
		var lineD = '';
		var firstX = X0, lastX = X1;
		pts.forEach(function(p, k) {
			var x = X0 + (k / (pts.length - 1)) * (X1 - X0);
			var y = Y1 - ((p[idx] || 0) / max) * (Y1 - Y0);
			if (k === 0) firstX = x;
			lastX = x;
			lineD += (k === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
		});
		var areaD = lineD + 'L' + lastX.toFixed(1) + ',' + Y1 + 'L' + firstX.toFixed(1) + ',' + Y1 + 'Z';
		svg.appendChild(svgNode('path', {
			d: areaD,
			fill: idx === 0 ? 'url(#mf-dev-gd)' : 'url(#mf-dev-gu)'
		}));
		svg.appendChild(svgNode('path', {
			d: lineD,
			fill: 'none',
			stroke: idx === 0 ? 'var(--mf-down)' : 'var(--mf-up)',
			'stroke-width': 2,
			'stroke-linecap': 'round',
			'stroke-linejoin': 'round'
		}));
	});

	return svg;
}

function createDailyBarChart(dates, series) {
	var W = 388, H = 114, X0 = 8, X1 = 380, Y0 = 12, Y1 = 88;
	var wrap = el('div', 'mf-daily-chart-box');
	var svg = svgNode('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '最近 7 天每日上下行流量柱状图', class: 'mf-drawer-chart-svg mf-daily-svg' });
	var tip = el('div', 'mf-chart-tip mf-daily-tip');
	tip.style.display = 'none';

	for (var g = 0; g < 3; g++) {
		var gy = Y0 + (g / 2) * (Y1 - Y0);
		svg.appendChild(svgNode('line', {
			x1: X0, x2: X1, y1: gy.toFixed(1), y2: gy.toFixed(1),
			stroke: 'var(--mf-border)', 'stroke-dasharray': g === 2 ? '' : '3,3', 'stroke-width': 1
		}));
	}

	var rows = (series && series.length === 7)
		? series
		: [[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0]];
	var maxBytes = 0;
	rows.forEach(function(pair) {
		var rx = pair[0] || 0, tx = pair[1] || 0;
		if (rx > maxBytes) maxBytes = rx;
		if (tx > maxBytes) maxBytes = tx;
	});

	var hasAny = maxBytes > 0;
	if (!hasAny)
		maxBytes = 1;

	var slotW = (X1 - X0) / 7;
	var barW = 12;

	var hoverRect = svgNode('rect', {
		y: Y0 - 4,
		width: (slotW - 6).toFixed(1),
		height: (Y1 - Y0 + 8).toFixed(1),
		rx: 6,
		class: 'mf-daily-hover-bg'
	});
	hoverRect.style.display = 'none';
	svg.appendChild(hoverRect);

	function showDayTip(i, cx, dStr, shortLabel, rx, tx) {
		hoverRect.setAttribute('x', (X0 + slotW * i + 3).toFixed(1));
		hoverRect.style.display = '';

		var dateTitle = i === 6 && dStr ? ('今日 · ' + dStr.slice(5)) : (dStr || shortLabel);
		tip.replaceChildren(
			el('div', 'mf-tip-time', dateTitle),
			add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot down'), el('span', '', '下载'), el('strong', '', core.bytes(rx))]),
			add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot up'), el('span', '', '上传'), el('strong', '', core.bytes(tx))]),
			add(el('div', 'mf-tip-row mf-tip-total'), [el('span', '', '合计'), el('strong', '', core.bytes(rx + tx))])
		);
		tip.style.display = '';
		var pct = (cx / W) * 100;
		if (pct > 54) {
			tip.style.left = '';
			tip.style.right = ((100 - pct) + 2) + '%';
			tip.classList.add('is-right');
		} else {
			tip.style.right = '';
			tip.style.left = (pct + 2) + '%';
			tip.classList.remove('is-right');
		}
	}

	function hideDayTip() {
		hoverRect.style.display = 'none';
		tip.style.display = 'none';
	}

	rows.forEach(function(pair, i) {
		var rx = pair[0] || 0;
		var tx = pair[1] || 0;
		var cx = X0 + slotW * (i + 0.5);
		var dStr = (dates && dates[i]) ? dates[i] : '';
		var shortLabel = i === 6 ? '今日' : (dStr.length >= 10 ? dStr.slice(5) : dStr);

		var group = svgNode('g', { class: 'mf-daily-slot' });

		var rxH = rx > 0 ? Math.max(3, (rx / maxBytes) * (Y1 - Y0)) : 2;
		var txH = tx > 0 ? Math.max(3, (tx / maxBytes) * (Y1 - Y0)) : 2;

		group.appendChild(svgNode('rect', {
			x: (cx - barW - 1.5).toFixed(1),
			y: (Y1 - rxH).toFixed(1),
			width: barW,
			height: rxH.toFixed(1),
			rx: 3,
			fill: rx > 0 ? 'var(--mf-down)' : 'var(--mf-border)',
			opacity: rx > 0 ? '0.92' : '0.45'
		}));
		group.appendChild(svgNode('rect', {
			x: (cx + 1.5).toFixed(1),
			y: (Y1 - txH).toFixed(1),
			width: barW,
			height: txH.toFixed(1),
			rx: 3,
			fill: tx > 0 ? 'var(--mf-up)' : 'var(--mf-border)',
			opacity: tx > 0 ? '0.88' : '0.45'
		}));

		var lbl = svgNode('text', {
			x: cx.toFixed(1),
			y: 106,
			'font-size': 10,
			'text-anchor': 'middle',
			fill: i === 6 ? 'var(--mf-ink)' : 'var(--mf-muted)',
			'font-weight': i === 6 ? '600' : '400'
		});
		lbl.textContent = shortLabel;
		group.appendChild(lbl);

		// Full-column hit area so hovering anywhere over a day triggers the tooltip immediately
		var hit = svgNode('rect', {
			x: (X0 + slotW * i).toFixed(1),
			y: 0,
			width: slotW.toFixed(1),
			height: H,
			fill: 'transparent'
		});
		hit.addEventListener('mouseenter', function() {
			showDayTip(i, cx, dStr, shortLabel, rx, tx);
		});
		hit.addEventListener('click', function() {
			showDayTip(i, cx, dStr, shortLabel, rx, tx);
		});
		group.appendChild(hit);

		svg.appendChild(group);
	});

	svg.addEventListener('mouseleave', hideDayTip);

	if (!hasAny) {
		var note = svgNode('text', { x: W / 2, y: 48, 'font-size': 11, 'text-anchor': 'middle', fill: 'var(--mf-muted)' });
		note.textContent = '近 7 天按日统计已开启，随流量自动累积';
		svg.appendChild(note);
	}

	add(wrap, [svg, tip]);
	return wrap;
}

return baseclass.extend({
	createMiniAreaChart: createMiniAreaChart,
	createDailyBarChart: createDailyBarChart
});
