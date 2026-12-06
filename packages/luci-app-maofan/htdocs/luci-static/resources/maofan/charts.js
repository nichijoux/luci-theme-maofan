'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

const { el, add, setText, show, svgNode } = dom;
const BYTE_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1024, 2048, 5120, 10240, 20480, 51200, 102400];
const pad2 = n => String(n).padStart(2, '0');
const svgText = (x, y, text, attrs) => svgNode('text', Object.assign({ x, y, 'font-size': 11, 'text-anchor': 'middle', fill: 'var(--mf-muted)' }, attrs), text);
const formatClock = (sec, withSec) => {
	const d = new Date(sec * 1000), hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
	return withSec ? `${hm}:${pad2(d.getSeconds())}` : hm;
};

function makeGradients(downId, upId, downOp, upOp) {
	return add(svgNode('defs'), [[downId, 'var(--mf-down)', downOp], [upId, 'var(--mf-up)', upOp]].map(([id, c, op]) =>
		add(svgNode('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' }), [
			svgNode('stop', { offset: '0%', 'stop-color': c, 'stop-opacity': op }),
			svgNode('stop', { offset: '100%', 'stop-color': c, 'stop-opacity': '0.01' })
		])
	));
}

function addGrid(target, x0, x1, y0, y1, count, onLine) {
	for (let i = 0; i < count; i++) {
		const y = y0 + (i / (count - 1)) * (y1 - y0), ys = y.toFixed(1);
		target.appendChild(svgNode('line', {
			x1: x0, x2: x1, y1: ys, y2: ys, stroke: 'var(--mf-border)',
			'stroke-dasharray': i === count - 1 ? '' : '3,3', 'stroke-width': 1
		}));
		if (onLine) onLine(i, y);
	}
}

function createTooltip(cls, totalLabel) {
	const box = el('div', cls || 'mf-chart-tip', null, { style: { display: 'none' } });
	const tipTime = el('div', 'mf-tip-time'), tipDown = el('strong'), tipUp = el('strong'), tipTotal = el('strong');
	const tipTotalRow = add(el('div', 'mf-tip-row mf-tip-total'), [el('span', '', totalLabel || '全家合计'), tipTotal]);
	add(box, [
		tipTime,
		add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot down'), el('span', '', '下载'), tipDown]),
		add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot up'), el('span', '', '上传'), tipUp]),
		tipTotalRow
	]);
	return {
		el: box,
		set(title, rx, tx, total) {
			setText(tipTime, title); setText(tipDown, rx); setText(tipUp, tx);
			show(tipTotalRow, total != null);
			if (total != null) setText(tipTotal, total);
		},
		position(pct, flipAt, pad) {
			const right = pct > flipAt, p = pad || 0;
			box.style.display = '';
			box.style.left = right ? '' : `${pct + p}%`;
			box.style.right = right ? `${100 - pct + p}%` : '';
			box.classList.toggle('is-right', right);
		}
	};
}

function addBarPair(g, cx, y1, h, rx, tx, max, barW, gapW, radius) {
	const half = gapW / 2;
	[[rx, cx - barW - half, 'var(--mf-down)', '0.92'], [tx, cx + half, 'var(--mf-up)', '0.88']].forEach(([v, x, color, op]) => {
		const bh = v > 0 ? Math.max(3, (v / max) * h) : 2;
		g.appendChild(svgNode('rect', {
			x: x.toFixed(1), y: (y1 - bh).toFixed(1), width: barW.toFixed(1), height: bh.toFixed(1),
			rx: radius, fill: v > 0 ? color : 'var(--mf-border)', opacity: v > 0 ? op : '0.45'
		}));
	});
}

function createSparkline(values, colorVar) {
	const w = 60, h = 17;
	const svg = svgNode('svg', { viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true', class: 'mf-spark' });
	const pts = (values || []).filter(v => v != null && Number.isFinite(v));
	if (pts.length < 2) {
		svg.appendChild(svgNode('line', { x1: 2, x2: w - 2, y1: h - 3, y2: h - 3, stroke: 'var(--mf-border)', 'stroke-width': 1.4, 'stroke-linecap': 'round' }));
		return svg;
	}
	const peak = Math.max(...pts), max = peak > 0 ? peak : 1;
	const d = pts.map((v, i) => `${i ? 'L' : 'M'}${(2 + (i / (pts.length - 1)) * (w - 4)).toFixed(1)},${((h - 2.5) - (v / max) * (h - 5)).toFixed(1)}`).join('');
	svg.appendChild(svgNode('path', { d, fill: 'none', stroke: colorVar, 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
	return svg;
}

const niceByteCeiling = peak => {
	if (peak <= 0) return 10 * 1048576;
	const mb = peak / 1048576;
	return (BYTE_STEPS.find(s => mb <= s) || Math.ceil(mb / 102400) * 102400) * 1048576;
};

const formatAxisBytes = b => {
	if (b <= 0) return '0 MB';
	const [unit, div] = b >= 1073741824 ? ['GB', 1073741824] : ['MB', 1048576];
	const v = b / div;
	return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${unit}`;
};

function createTrafficChart(container) {
	const state = { mode: 'line', samples: [], seconds: 300, start: 0, max: 10, hoverX: null, barSig: null, lineSig: null };
	let hoverFrame = null, lineAxisSig = null, clockLabels = [], destroyed = false;
	const svg = svgNode('svg', { viewBox: '0 0 720 218', role: 'img', class: 'mf-chart-svg' });
	const tip = createTooltip('mf-chart-tip', '全家合计');
	add(container, [svg, tip.el]);

	let X0 = 58, W = 706 - X0;
	const X1 = 706, Y0 = 18, Y1 = 178, H = Y1 - Y0;
	const setAxisLeft = val => { X0 = val; W = X1 - X0; };
	const calcY = bps => Y1 - (Math.min(state.max, Math.max(0, (bps || 0) * 8 / 1e6)) / state.max) * H;

	const gridLayer = svgNode('g'), areaLayer = svgNode('g'), lineLayer = svgNode('g'), axisLayer = svgNode('g'), hoverLayer = svgNode('g');
	const hoverLine = svgNode('line', { y1: Y0, y2: Y1, stroke: 'var(--mf-muted)', 'stroke-width': 1, 'stroke-dasharray': '3,3', opacity: '0.65' });
	const dotDown = svgNode('circle', { r: 4, fill: 'var(--mf-down)', stroke: 'var(--mf-card)', 'stroke-width': 2 });
	const dotUp = svgNode('circle', { r: 4, fill: 'var(--mf-up)', stroke: 'var(--mf-card)', 'stroke-width': 2 });
	hoverLayer.style.display = 'none';
	add(hoverLayer, [hoverLine, dotDown, dotUp]);
	add(svg, [makeGradients('mf-grad-down', 'mf-grad-up', '0.26', '0.16'), gridLayer, areaLayer, lineLayer, axisLayer, hoverLayer]);

	const drawYAxis = labelFor => addGrid(gridLayer, X0, X1, Y0, Y1, 5, (i, y) => {
		axisLayer.appendChild(svgText(X0 - 8, (y + 4).toFixed(1), labelFor(1 - i / 4), { 'text-anchor': 'end' }));
	});

	function hideHover() {
		state.hoverX = null;
		if (hoverFrame != null) cancelAnimationFrame(hoverFrame);
		hoverFrame = null;
		hoverLayer.style.display = tip.el.style.display = 'none';
	}

	function updateHover(clientX) {
		if (state.mode !== 'line') return;
		const rect = svg.getBoundingClientRect();
		if (!rect.width) return;
		const svgX = ((clientX - rect.left) / rect.width) * 720;
		if (svgX < X0 || svgX > X1 || !state.samples.length) return hideHover();
		const targetTime = state.start + ((svgX - X0) / W) * state.seconds;
		let lo = 0, hi = state.samples.length;
		while (lo < hi) { const mid = (lo + hi) >>> 1; if (state.samples[mid].time < targetTime) lo = mid + 1; else hi = mid; }
		const before = state.samples[lo - 1], after = state.samples[lo];
		const best = !before ? after : (!after || targetTime - before.time <= after.time - targetTime ? before : after);
		if (!best || Math.abs(best.time - targetTime) > Math.max(15, state.seconds / 25)) return hideHover();
		const px = X0 + ((best.time - state.start) / state.seconds) * W, pxStr = px.toFixed(1);
		hoverLine.setAttribute('x1', pxStr); hoverLine.setAttribute('x2', pxStr);
		dotDown.setAttribute('cx', pxStr); dotDown.setAttribute('cy', calcY(best.rx).toFixed(1));
		dotUp.setAttribute('cx', pxStr); dotUp.setAttribute('cy', calcY(best.tx).toFixed(1));
		hoverLayer.style.display = '';
		tip.set(formatClock(best.time, true), core.rate(best.rx), core.rate(best.tx));
		tip.position((px / 720) * 100, 72);
	}

	svg.addEventListener('mousemove', e => {
		if (state.mode !== 'line') return;
		state.hoverX = e.clientX;
		if (hoverFrame == null) {
			hoverFrame = requestAnimationFrame(() => {
				hoverFrame = null;
				if (!destroyed && state.hoverX != null) updateHover(state.hoverX);
			});
		}
	});
	svg.addEventListener('mouseleave', hideHover);

	function updateBars(mode, stats) {
		if (destroyed) return;
		const isToday = mode === 'today', count = isToday ? 24 : 7;
		const src = isToday
			? (stats && Array.isArray(stats.hourly) && stats.hourly.length === 24 ? stats.hourly : [])
			: ((stats && Array.isArray(stats.daily)) ? stats.daily : []);
		const dates = (stats && Array.isArray(stats.dates)) ? stats.dates : [];
		const curIdx = isToday ? (stats && stats.current_hour != null ? stats.current_hour : -1) : 6;
		const rows = [], labels = [], tipTitles = [];
		for (let i = 0; i < count; i++) {
			const [rx = 0, tx = 0] = src[i] || [];
			rows.push([rx, tx]);
			if (isToday) {
				const hh = pad2(i);
				labels.push(i % 3 === 0 || i === 23 ? `${hh}:00` : '');
				tipTitles.push(`今日 ${hh}:00 - ${pad2((i + 1) % 24)}:00`);
			} else {
				const ds = dates[i] || '';
				labels.push(i === 6 ? '今日' : (ds.length >= 10 ? ds.slice(5) : ds));
				tipTitles.push(i === 6 && ds ? `今日 · ${ds.slice(5)}` : (ds || `第 ${i + 1} 天`));
			}
		}
		const sig = `${mode}|${curIdx}|${JSON.stringify(rows)}|${JSON.stringify(labels)}`;
		if (state.mode === mode && state.barSig === sig) return;
		state.mode = mode; lineAxisSig = null; clockLabels = []; state.barSig = sig;
		hideHover();

		svg.setAttribute('aria-label', isToday ? '今日全家庭每小时上下行流量' : '最近 7 天全家庭每日上下行流量');
		[gridLayer, areaLayer, lineLayer, axisLayer].forEach(l => l.replaceChildren());
		const peak = rows.reduce((m, [rx, tx]) => Math.max(m, rx, tx), 0);
		const maxBytes = niceByteCeiling(peak);
		setAxisLeft(formatAxisBytes(maxBytes).length >= 7 ? 62 : 58);
		drawYAxis(ratio => formatAxisBytes(maxBytes * ratio));

		const slotW = W / count, barW = isToday ? Math.max(5, Math.min(9, slotW * 0.34)) : 18, gapW = isToday ? 1.5 : 4;
		const hoverBg = svgNode('rect', { y: Y0 - 2, width: Math.max(10, slotW - 4).toFixed(1), height: (H + 4).toFixed(1), rx: 6, class: 'mf-bar-hover-bg' });
		hoverBg.style.display = 'none';
		areaLayer.appendChild(hoverBg);

		rows.forEach(([rx, tx], idx) => {
			const cx = X0 + slotW * (idx + 0.5);
			const g = svgNode('g', { class: 'mf-bar-hover-slot' });
			addBarPair(g, cx, Y1, H, rx, tx, maxBytes, barW, gapW, isToday ? 2 : 4);
			if (labels[idx]) {
				axisLayer.appendChild(svgText(cx.toFixed(1), 204, labels[idx], {
					fill: idx === curIdx ? 'var(--mf-ink)' : 'var(--mf-muted)', 'font-weight': idx === curIdx ? '650' : '400'
				}));
			}
			const hit = svgNode('rect', { x: (X0 + slotW * idx).toFixed(1), y: Y0 - 4, width: slotW.toFixed(1), height: H + 30, fill: 'transparent' });
			const onSlot = () => {
				hoverBg.setAttribute('x', (X0 + slotW * idx + 2).toFixed(1));
				hoverBg.style.display = '';
				tip.set(tipTitles[idx], core.bytes(rx), core.bytes(tx), core.bytes(rx + tx));
				tip.position((cx / 720) * 100, 68);
			};
			hit.addEventListener('mouseenter', onSlot);
			hit.addEventListener('click', onSlot);
			g.appendChild(hit);
			lineLayer.appendChild(g);
		});

		if (peak <= 0) {
			axisLayer.appendChild(svgText(380, 102, isToday ? '今日按小时统计已启动，随家庭流量自动累积' : '近 7 天统计已启动，随家庭流量自动累积', { 'font-size': 12 }));
		}
		svg.onmouseleave = () => { hoverBg.style.display = tip.el.style.display = 'none'; };
	}

	function update(samples, seconds) {
		if (destroyed) return;
		const sig = `${seconds}:${(samples || []).length}|` + (samples || []).map(s => s ? `${s.time},${s.rx == null ? '' : s.rx},${s.tx == null ? '' : s.tx}` : ',,').join('|');
		if (state.mode === 'line' && state.lineSig === sig) return;
		state.lineSig = sig; state.mode = 'line'; state.barSig = null; svg.onmouseleave = null;
		state.samples = samples; state.seconds = seconds;
		svg.setAttribute('aria-label', `最近 ${seconds / 60} 分钟上下行流量曲线`);
		areaLayer.replaceChildren(); lineLayer.replaceChildren();

		const end = samples.length ? samples[samples.length - 1].time : 0, start = end - seconds;
		const valid = [], inWindow = [];
		let peakBytes = 0, sorted = true, prevT = -Infinity;
		for (const s of samples) {
			if (!s || s.time < prevT) sorted = false;
			if (s && s.time >= prevT) prevT = s.time;
			if (!s || s.rx == null) continue;
			valid.push(s);
			if (s.time >= start) { inWindow.push(s); peakBytes = Math.max(peakBytes, s.rx || 0, s.tx || 0); }
		}
		if (!valid.length) {
			gridLayer.replaceChildren(); axisLayer.replaceChildren(); lineAxisSig = null; clockLabels = [];
			axisLayer.appendChild(svgText(360, 108, '正在采集真实流量…', { 'font-size': 13 }));
			return hideHover();
		}

		const mbps = peakBytes * 8 / 1e6;
		const max = mbps <= 0.5 ? 1 : mbps <= 2 ? 2 : mbps <= 5 ? 5 : mbps <= 10 ? 10
			: mbps <= 100 ? Math.ceil(mbps / 10) * 10 : mbps <= 400 ? Math.ceil(mbps / 40) * 40 : Math.ceil(mbps / 100) * 100;
		state.start = start; state.max = max;
		state.samples = sorted ? inWindow : inWindow.slice().sort((a, b) => a.time - b.time);
		setAxisLeft(max >= 1000 ? 62 : (max >= 100 ? 65 : 58));

		const axisSig = `${max}|${X0}`;
		if (lineAxisSig !== axisSig) {
			lineAxisSig = axisSig;
			gridLayer.replaceChildren(); axisLayer.replaceChildren(); clockLabels = [];
			drawYAxis(ratio => {
				const v = max * ratio;
				return v >= 1000
					? `${v / 1000 >= 10 ? Math.round(v / 1000) : (v / 1000).toFixed(1).replace(/\.0$/, '')} Gbps`
					: `${max <= 2 ? v.toFixed(1) : Math.round(v)} Mbps`;
			});
		}

		const gapLimit = Math.max(15, seconds / 20);
		[['rx', 'mf-grad-down', 'var(--mf-down)'], ['tx', 'mf-grad-up', 'var(--mf-up)']].forEach(([key, grad, stroke]) => {
			const segments = [];
			let seg = [];
			// Missing values split each direction independently; keep the full sample stream.
			for (const s of samples) {
				if (!s || s.time < start || s[key] == null || (seg.length && s.time - seg[seg.length - 1].time > gapLimit)) {
					if (seg.length) { segments.push(seg); seg = []; }
					if (!s || s.time < start || s[key] == null) continue;
				}
				seg.push(s);
			}
			if (seg.length) segments.push(seg);
			segments.forEach(pts => {
				let firstX = 0, lastX = 0;
				const lineD = pts.map((s, idx) => {
					const x = X0 + ((s.time - start) / seconds) * W;
					if (!idx) firstX = x; lastX = x;
					return `${idx ? 'L' : 'M'}${x.toFixed(1)},${calcY(s[key]).toFixed(1)}`;
				}).join('');
				if (pts.length >= 2) {
					areaLayer.appendChild(svgNode('path', { d: `${lineD}L${lastX.toFixed(1)},${Y1}L${firstX.toFixed(1)},${Y1}Z`, fill: `url(#${grad})` }));
				}
				lineLayer.appendChild(svgNode('path', { d: lineD, fill: 'none', stroke, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
			});
		});

		for (let k = 0; k <= 5; k++) {
			if (!clockLabels[k]) {
				clockLabels[k] = svgText((X0 + (k / 5) * W).toFixed(1), 204, '', { 'text-anchor': k === 0 ? 'start' : (k === 5 ? 'end' : 'middle') });
				axisLayer.appendChild(clockLabels[k]);
			}
			setText(clockLabels[k], formatClock(Math.round(start + (k / 5) * seconds), false));
		}
		if (state.hoverX != null) updateHover(state.hoverX);
	}

	return { update, updateBars, destroy() { destroyed = true; hideHover(); state.samples = []; } };
}

return baseclass.extend({ createTrafficChart, createSparkline, makeGradients, addGrid, createTooltip, addBarPair, svgText });
