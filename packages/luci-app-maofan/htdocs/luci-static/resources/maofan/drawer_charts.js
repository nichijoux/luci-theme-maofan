'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.core as core';
'require maofan.charts as charts';

const { el, add, svgNode } = dom;

function createMiniAreaChart(history) {
	const W = 388, H = 96, X0 = 8, X1 = 380, Y0 = 10, Y1 = 86;
	const svg = svgNode('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '设备近期流量趋势', class: 'mf-drawer-chart-svg' });
	svg.appendChild(charts.makeGradients('mf-dev-gd', 'mf-dev-gu', '0.28', '0.18'));
	charts.addGrid(svg, X0, X1, Y0, Y1, 3);

	const pts = (history || []).filter(p => Array.isArray(p) && p.length >= 2);
	if (pts.length < 2) {
		svg.appendChild(charts.svgText(W / 2, 52, '趋势数据积累中…'));
		return svg;
	}
	const max = pts.reduce((m, [rx, tx]) => Math.max(m, rx || 0, tx || 0), 1);
	[[0, 'mf-dev-gd', 'var(--mf-down)'], [1, 'mf-dev-gu', 'var(--mf-up)']].forEach(([idx, grad, stroke]) => {
		let firstX = X0, lastX = X1;
		const lineD = pts.map((p, k) => {
			const x = X0 + (k / (pts.length - 1)) * (X1 - X0), y = Y1 - ((p[idx] || 0) / max) * (Y1 - Y0);
			if (!k) firstX = x; lastX = x;
			return `${k ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
		}).join('');
		add(svg, [
			svgNode('path', { d: `${lineD}L${lastX.toFixed(1)},${Y1}L${firstX.toFixed(1)},${Y1}Z`, fill: `url(#${grad})` }),
			svgNode('path', { d: lineD, fill: 'none', stroke, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
		]);
	});
	return svg;
}

function createDailyBarChart(dates, series) {
	const W = 388, H = 114, X0 = 8, X1 = 380, Y0 = 12, Y1 = 88;
	const svg = svgNode('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '最近 7 天每日上下行流量柱状图', class: 'mf-drawer-chart-svg mf-daily-svg' });
	const tip = charts.createTooltip('mf-chart-tip mf-daily-tip', '合计');
	charts.addGrid(svg, X0, X1, Y0, Y1, 3);

	const rows = series && series.length === 7 ? series : Array.from({ length: 7 }, () => [0, 0]);
	const peak = rows.reduce((m, [rx, tx]) => Math.max(m, rx || 0, tx || 0), 0);
	const maxBytes = peak || 1, slotW = (X1 - X0) / 7;
	const hoverRect = svgNode('rect', { y: Y0 - 4, width: (slotW - 6).toFixed(1), height: (Y1 - Y0 + 8).toFixed(1), rx: 6, class: 'mf-daily-hover-bg' });
	hoverRect.style.display = 'none';
	svg.appendChild(hoverRect);

	rows.forEach(([rx = 0, tx = 0], i) => {
		const cx = X0 + slotW * (i + 0.5), dStr = (dates && dates[i]) || '';
		const shortLabel = i === 6 ? '今日' : (dStr.length >= 10 ? dStr.slice(5) : dStr);
		const group = svgNode('g', { class: 'mf-daily-slot' });
		charts.addBarPair(group, cx, Y1, Y1 - Y0, rx, tx, maxBytes, 12, 3, 3);
		group.appendChild(charts.svgText(cx.toFixed(1), 106, shortLabel, {
			'font-size': 10, fill: i === 6 ? 'var(--mf-ink)' : 'var(--mf-muted)', 'font-weight': i === 6 ? '600' : '400'
		}));
		const hit = svgNode('rect', { x: (X0 + slotW * i).toFixed(1), y: 0, width: slotW.toFixed(1), height: H, fill: 'transparent' });
		const onDay = () => {
			hoverRect.setAttribute('x', (X0 + slotW * i + 3).toFixed(1));
			hoverRect.style.display = '';
			tip.set(i === 6 && dStr ? `今日 · ${dStr.slice(5)}` : (dStr || shortLabel), core.bytes(rx), core.bytes(tx), core.bytes(rx + tx));
			tip.position((cx / W) * 100, 54, 2);
		};
		hit.addEventListener('mouseenter', onDay);
		hit.addEventListener('click', onDay);
		group.appendChild(hit);
		svg.appendChild(group);
	});

	svg.addEventListener('mouseleave', () => { hoverRect.style.display = tip.el.style.display = 'none'; });
	if (!peak) svg.appendChild(charts.svgText(W / 2, 48, '近 7 天按日统计已开启，随流量自动累积'));
	return add(el('div', 'mf-daily-chart-box'), [svg, tip.el]);
}

return baseclass.extend({ createMiniAreaChart, createDailyBarChart });
