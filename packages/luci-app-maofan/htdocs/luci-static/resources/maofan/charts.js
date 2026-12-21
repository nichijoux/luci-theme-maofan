'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

var el = dom.el;
var add = dom.add;
var svgNode = dom.svgNode;

function formatClock(unixSec, withSeconds) {
	var d = new Date(unixSec * 1000);
	var hh = String(d.getHours()).padStart(2, '0');
	var mm = String(d.getMinutes()).padStart(2, '0');
	if (!withSeconds)
		return hh + ':' + mm;
	var ss = String(d.getSeconds()).padStart(2, '0');
	return hh + ':' + mm + ':' + ss;
}

function createSparkline(values, colorVar) {
	var w = 60, h = 17;
	var svg = svgNode('svg', { viewBox: '0 0 ' + w + ' ' + h, 'aria-hidden': 'true', class: 'mf-spark' });
	var pts = (values || []).filter(function(v) { return v != null && Number.isFinite(v); });
	if (pts.length < 2) {
		svg.appendChild(svgNode('line', {
			x1: 2,
			x2: w - 2,
			y1: h - 3,
			y2: h - 3,
			stroke: 'var(--mf-border)',
			'stroke-width': 1.4,
			'stroke-linecap': 'round'
		}));
		return svg;
	}
	var max = Math.max.apply(null, pts);
	if (max <= 0)
		max = 1;
	var d = '';
	pts.forEach(function(v, idx) {
		var x = 2 + (idx / (pts.length - 1)) * (w - 4);
		var y = (h - 2.5) - (v / max) * (h - 5);
		d += (idx === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
	});
	svg.appendChild(svgNode('path', {
		d: d,
		fill: 'none',
		stroke: colorVar,
		'stroke-width': 1.6,
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round'
	}));
	return svg;
}

function createTrafficChart(container) {
	var state = { mode: 'line', samples: [], seconds: 300, start: 0, max: 10, hoverX: null, barSig: null, lineSig: null };
	var hoverFrame = null;
	var lineAxisSig = null;
	var clockLabels = [];
	var destroyed = false;
	var svg = svgNode('svg', { viewBox: '0 0 720 218', role: 'img', tabindex: '0', class: 'mf-chart-svg' });
	var tooltip = el('div', 'mf-chart-tip');
	tooltip.style.display = 'none';
	var tipTime = el('div', 'mf-tip-time');
	svg.setAttribute('aria-description', '左右方向键查看各时段，Esc 退出');
	tooltip.setAttribute('role', 'status');
	var tipDown = el('strong');
	var tipUp = el('strong');
	var tipTotal = el('strong');
	var tipTotalRow = add(el('div', 'mf-tip-row mf-tip-total'), [el('span', '', '合计'), tipTotal]);
	add(tooltip, [tipTime,
		add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot down'), el('span', '', '下载'), tipDown]),
		add(el('div', 'mf-tip-row'), [el('i', 'mf-tip-dot up'), el('span', '', '上传'), tipUp]), tipTotalRow]);
	function setTooltip(title, rx, tx, total) {
		dom.setText(tipTime, title);
		dom.setText(tipDown, rx);
		dom.setText(tipUp, tx);
		tipTotalRow.style.display = total == null ? 'none' : '';
		if (total != null) dom.setText(tipTotal, total);
	}
	add(container, [svg, tooltip]);

	var width = 720, height = 218, compact = false;
	var currentData = null, selectedIndex = null;
	var showBar = null, hoverBg = null, hideTimer = null;
	var X0 = 58, X1 = 706, W = X1 - X0, Y0 = 18, Y1 = 178, H = Y1 - Y0;
	function setAxisLeft(val) {
		X0 = val;
		W = X1 - X0;
	}

	// Build reusable defs & layers
	var defs = svgNode('defs');
	var gDown = svgNode('linearGradient', { id: 'mf-grad-down', x1: '0', y1: '0', x2: '0', y2: '1' });
	gDown.appendChild(svgNode('stop', { offset: '0%', 'stop-color': 'var(--mf-line-down)', 'stop-opacity': '0.26' }));
	gDown.appendChild(svgNode('stop', { offset: '100%', 'stop-color': 'var(--mf-line-down)', 'stop-opacity': '0.01' }));
	var gUp = svgNode('linearGradient', { id: 'mf-grad-up', x1: '0', y1: '0', x2: '0', y2: '1' });
	gUp.appendChild(svgNode('stop', { offset: '0%', 'stop-color': 'var(--mf-line-up)', 'stop-opacity': '0.16' }));
	gUp.appendChild(svgNode('stop', { offset: '100%', 'stop-color': 'var(--mf-line-up)', 'stop-opacity': '0.01' }));
	defs.appendChild(gDown);
	defs.appendChild(gUp);

	var gridLayer = svgNode('g');
	var areaLayer = svgNode('g');
	var lineLayer = svgNode('g');
	var axisLayer = svgNode('g');
	var hoverLayer = svgNode('g');

	var hoverLine = svgNode('line', { y1: Y0, y2: Y1, stroke: 'var(--mf-muted)', 'stroke-width': 1, 'stroke-dasharray': '3,3', opacity: '0.65' });
	var dotDown = svgNode('circle', { r: 4, fill: 'var(--mf-line-down)', stroke: 'var(--mf-card)', 'stroke-width': 2 });
	var dotUp = svgNode('circle', { r: 4, fill: 'var(--mf-line-up)', stroke: 'var(--mf-card)', 'stroke-width': 2 });
	hoverLayer.style.display = 'none';
	hoverLayer.appendChild(hoverLine);
	hoverLayer.appendChild(dotDown);
	hoverLayer.appendChild(dotUp);

	svg.appendChild(defs);
	svg.appendChild(gridLayer);
	svg.appendChild(areaLayer);
	svg.appendChild(lineLayer);
	svg.appendChild(axisLayer);
	svg.appendChild(hoverLayer);

	// Reflow the axes in CSS pixels instead of shrinking labels and hit targets with the SVG.
	var resize = typeof ResizeObserver === 'function' ? new ResizeObserver(function(entries) {
		var rect = entries[0].contentRect;
		if (destroyed || !rect.width || !rect.height) return;
		var w = Math.round(rect.width), h = Math.round(rect.height);
		if (w === width && h === height) return;
		width = w;
		height = h;
		compact = width < 480;
		X1 = width - (compact ? 10 : 14);
		Y0 = 14;
		Y1 = height - 26;
		H = Y1 - Y0;
		hoverLine.setAttribute('y1', Y0);
		hoverLine.setAttribute('y2', Y1);
		svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
		lineAxisSig = state.lineSig = state.barSig = null;
		hideHover();
		if (state.mode === 'line') {
			if (currentData) update(currentData, state.seconds);
		} else {
			updateBars(state.mode, currentData);
		}
	}) : null;
	if (resize) resize.observe(container);

	function placeTip(x) {
		var right = x > width / 2;
		tooltip.style.display = '';
		tooltip.style.left = right ? '' : Math.min(x + 10, Math.max(0, width - 154)) + 'px';
		tooltip.style.right = right ? Math.min(width - x + 10, Math.max(0, width - 154)) + 'px' : '';
	}

	function calcY(bytesPerSec) {
		var mbps = Math.min(state.max, Math.max(0, (bytesPerSec || 0) * 8 / 1e6));
		return Y1 - (mbps / state.max) * H;
	}

	function updateHover(clientX) {
		if (state.mode !== 'line')
			return;
		var rect = svg.getBoundingClientRect();
		if (!rect.width)
			return;
		var svgX = ((clientX - rect.left) / rect.width) * width;
		if (svgX < X0 || svgX > X1 || !state.samples.length) {
			hideHover();
			return;
		}
		var targetTime = state.start + ((svgX - X0) / W) * state.seconds;
		// Samples are sorted once per data update; locate the two surrounding times.
		var lo = 0, hi = state.samples.length;
		while (lo < hi) {
			var mid = (lo + hi) >>> 1;
			if (state.samples[mid].time < targetTime) lo = mid + 1;
			else hi = mid;
		}
		var before = state.samples[lo - 1];
		var after = state.samples[lo];
		var best = !before ? after : (!after || targetTime - before.time <= after.time - targetTime ? before : after);
		var bestDist = best ? Math.abs(best.time - targetTime) : Infinity;
		if (!best || bestDist > Math.max(15, state.seconds / 25)) {
			hideHover();
			return;
		}
		selectedIndex = best === after ? lo : lo - 1;
		showPoint(best);
	}

	function showPoint(best) {
		var px = X0 + ((best.time - state.start) / state.seconds) * W;
		var yDown = calcY(best.rx);
		var yUp = calcY(best.tx);

		hoverLine.setAttribute('x1', px.toFixed(1));
		hoverLine.setAttribute('x2', px.toFixed(1));
		dotDown.setAttribute('cx', px.toFixed(1));
		dotDown.setAttribute('cy', yDown.toFixed(1));
		dotUp.setAttribute('cx', px.toFixed(1));
		dotUp.setAttribute('cy', yUp.toFixed(1));
		hoverLayer.style.display = '';

		setTooltip(formatClock(best.time, true), core.rate(best.rx), core.rate(best.tx));
		placeTip(px);
	}

	function hideHover() {
		clearTimeout(hideTimer);
		selectedIndex = null;
		if (hoverBg) hoverBg.style.display = 'none';
		state.hoverX = null;
		if (hoverFrame != null) cancelAnimationFrame(hoverFrame);
		hoverFrame = null;
		hoverLayer.style.display = 'none';
		tooltip.style.display = 'none';
	}

	function trackPointer(e) {
		if (state.mode !== 'line')
			return;
		state.hoverX = e.clientX;
		if (hoverFrame == null) {
			hoverFrame = requestAnimationFrame(function() {
				hoverFrame = null;
				if (!destroyed && state.hoverX != null) updateHover(state.hoverX);
			});
		}
	}
	svg.addEventListener('mousemove', trackPointer);
	svg.addEventListener('mouseleave', hideHover);
	svg.addEventListener('pointercancel', hideHover);
	svg.addEventListener('blur', hideHover);
	function touchPoint(ev) {
		if (ev.pointerType === 'mouse') return;
		if (state.mode === 'line') {
			trackPointer(ev);
		} else if (showBar) {
			var rect = svg.getBoundingClientRect();
			var col = ((ev.clientX - rect.left) / rect.width * width - X0) / W;
			showBar(Math.floor(col * (state.mode === 'today' ? 24 : 7)));
		}
		clearTimeout(hideTimer);
		hideTimer = setTimeout(hideHover, 3000);
	}
	svg.addEventListener('pointerdown', touchPoint);
	svg.addEventListener('pointermove', touchPoint);
	svg.addEventListener('keydown', function(ev) {
		if (ev.key === 'Escape' && selectedIndex !== null) {
			ev.preventDefault();
			hideHover();
			return;
		}
		if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(ev.key) === -1) return;
		var line = state.mode === 'line';
		var last = (line ? state.samples.length : (state.mode === 'today' ? 24 : 7)) - 1;
		if (last < 0 || (!line && !showBar)) return;
		ev.preventDefault();
		clearTimeout(hideTimer);
		state.hoverX = null;
		var next = ev.key === 'Home' ? 0 : ev.key === 'End' ? last
			: ev.key === 'ArrowLeft' ? (selectedIndex == null ? last : selectedIndex - 1)
			: (selectedIndex == null ? 0 : selectedIndex + 1);
		selectedIndex = Math.min(last, Math.max(0, next));
		if (line) showPoint(state.samples[selectedIndex]);
		else showBar(selectedIndex);
	});

	function niceByteCeiling(peakBytes) {
		if (peakBytes <= 0)
			return 10 * 1048576;
		var mb = peakBytes / 1048576;
		var steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1024, 2048, 5120, 10240, 20480, 51200, 102400];
		for (var i = 0; i < steps.length; i++) {
			if (mb <= steps[i])
				return steps[i] * 1048576;
		}
		return Math.ceil(mb / 102400) * 102400 * 1048576;
	}

	function formatAxisBytes(b) {
		if (b <= 0)
			return '0 MB';
		if (b >= 1073741824) {
			var g = b / 1073741824;
			return (g >= 10 ? Math.round(g) : g.toFixed(1)) + ' GB';
		}
		var m = b / 1048576;
		return (m >= 10 ? Math.round(m) : m.toFixed(1)) + ' MB';
	}

	function updateBars(mode, stats) {
		if (destroyed) return;
		currentData = stats;
		var rows = [];
		var labels = [];
		var tipTitles = [];
		var curIdx = -1;
		if (mode === 'today') {
			var hourly = (stats && Array.isArray(stats.hourly) && stats.hourly.length === 24) ? stats.hourly : [];
			curIdx = stats && stats.current_hour != null ? stats.current_hour : -1;
			for (var h = 0; h < 24; h++) {
				var pair = hourly[h] || [0, 0];
				var hh = String(h).padStart(2, '0');
				var hhNext = String((h + 1) % 24).padStart(2, '0');
				rows.push([pair[0] || 0, pair[1] || 0]);
				labels.push(h % (compact ? 6 : 3) === 0 || (!compact && h === 23) ? (hh + ':00') : '');
				tipTitles.push('今日 ' + hh + ':00 - ' + hhNext + ':00');
			}
		} else {
			var dates = (stats && Array.isArray(stats.dates)) ? stats.dates : [];
			var daily = (stats && Array.isArray(stats.daily)) ? stats.daily : [];
			curIdx = 6;
			for (var d = 0; d < 7; d++) {
				var dp = daily[d] || [0, 0];
				var ds = dates[d] || '';
				rows.push([dp[0] || 0, dp[1] || 0]);
				labels.push(d === 6 ? '今日' : (compact && d % 2 ? '' : (ds.length >= 10 ? ds.slice(5) : ds)));
				tipTitles.push(d === 6 && ds ? ('今日 · ' + ds.slice(5)) : (ds || ('第 ' + (d + 1) + ' 天')));
			}
		}

		var sig = mode + '|' + curIdx + '|' + JSON.stringify(rows) + '|' + JSON.stringify(labels);
		if (state.mode === mode && state.barSig === sig)
			return;
		state.mode = mode;
		lineAxisSig = null;
		clockLabels = [];
		state.barSig = sig;
		hideHover();

		svg.setAttribute('aria-label', mode === 'today' ? '今日全家庭每小时上下行流量' : '最近 7 天全家庭每日上下行流量');
		gridLayer.replaceChildren();
		areaLayer.replaceChildren();
		lineLayer.replaceChildren();
		axisLayer.replaceChildren();

		var peak = 0;
		rows.forEach(function(r) {
			if (r[0] > peak) peak = r[0];
			if (r[1] > peak) peak = r[1];
		});
		var maxBytes = niceByteCeiling(peak);
		setAxisLeft(formatAxisBytes(maxBytes).length >= 7 ? 62 : 58);

		for (var i = 0; i < 5; i++) {
			var y = Y0 + (i / 4) * H;
			gridLayer.appendChild(svgNode('line', {
				x1: X0, x2: X1, y1: y.toFixed(1), y2: y.toFixed(1),
				stroke: 'var(--mf-border)', 'stroke-dasharray': i === 4 ? '' : '3,3', 'stroke-width': 1
			}));
			var val = maxBytes * (1 - i / 4);
			var yt = svgNode('text', { x: X0 - 8, y: (y + 4).toFixed(1), 'font-size': 11, 'text-anchor': 'end', fill: 'var(--mf-muted)' });
			yt.textContent = formatAxisBytes(val);
			axisLayer.appendChild(yt);
		}

		var n = rows.length;
		var slotW = W / n;
		var barW = mode === 'today' ? Math.min(9, slotW * 0.34) : Math.min(18, slotW * 0.33);
		var gapW = mode === 'today' ? 1.5 : 4;

		hoverBg = svgNode('rect', {
			y: Y0 - 2,
			width: Math.max(10, slotW - 4).toFixed(1),
			height: (H + 4).toFixed(1),
			rx: 6,
			class: 'mf-bar-hover-bg'
		});
		hoverBg.style.display = 'none';
		areaLayer.appendChild(hoverBg);

		showBar = function(idx) {
			if (idx < 0 || idx >= n) return hideHover();
			selectedIndex = idx;
			var rx = rows[idx][0], tx = rows[idx][1];
			hoverBg.setAttribute('x', (X0 + slotW * idx + 2).toFixed(1));
			hoverBg.style.display = '';
			setTooltip(tipTitles[idx], core.bytes(rx), core.bytes(tx), core.bytes(rx + tx));
			placeTip(X0 + slotW * (idx + 0.5));
		};

		rows.forEach(function(pair, idx) {
			var rx = pair[0], tx = pair[1];
			var cx = X0 + slotW * (idx + 0.5);
			var rxH = rx > 0 ? Math.max(3, (rx / maxBytes) * H) : 2;
			var txH = tx > 0 ? Math.max(3, (tx / maxBytes) * H) : 2;
			var g = svgNode('g', { class: 'mf-bar-hover-slot' });

			g.appendChild(svgNode('rect', {
				x: (cx - barW - gapW / 2).toFixed(1),
				y: (Y1 - rxH).toFixed(1),
				width: barW.toFixed(1),
				height: rxH.toFixed(1),
				rx: mode === 'today' ? 2 : 4,
				fill: rx > 0 ? 'var(--mf-line-down)' : 'var(--mf-border)',
				opacity: rx > 0 ? '0.92' : '0.45'
			}));
			g.appendChild(svgNode('rect', {
				x: (cx + gapW / 2).toFixed(1),
				y: (Y1 - txH).toFixed(1),
				width: barW.toFixed(1),
				height: txH.toFixed(1),
				rx: mode === 'today' ? 2 : 4,
				fill: tx > 0 ? 'var(--mf-line-up)' : 'var(--mf-border)',
				opacity: tx > 0 ? '0.88' : '0.45'
			}));

			if (labels[idx]) {
				var xl = svgNode('text', {
					x: cx.toFixed(1),
					y: height - 6,
					'font-size': 11,
					'text-anchor': idx === n - 1 && mode === 'today' ? 'end' : 'middle',
					fill: idx === curIdx ? 'var(--mf-ink)' : 'var(--mf-muted)',
					'font-weight': idx === curIdx ? '650' : '400'
				});
				xl.textContent = labels[idx];
				axisLayer.appendChild(xl);
			}

			var hit = svgNode('rect', {
				x: (X0 + slotW * idx).toFixed(1),
				y: Y0 - 4,
				width: slotW.toFixed(1),
				height: H + 30,
				fill: 'transparent'
			});
			hit.addEventListener('mouseenter', function() { showBar(idx); });
			hit.addEventListener('click', function() { showBar(idx); });
			g.appendChild(hit);
			lineLayer.appendChild(g);
		});

		if (peak <= 0) {
			var emptyNote = svgNode('text', { x: width / 2, y: height / 2, 'font-size': 12, 'text-anchor': 'middle', fill: 'var(--mf-muted)' });
			emptyNote.textContent = '暂无流量记录';
			axisLayer.appendChild(emptyNote);
		}

	}

	function update(samples, seconds) {
		if (destroyed) return;
		currentData = samples;
		var sig = seconds + '|' + JSON.stringify(samples.map(function(s) { return [s.time, s.rx, s.tx]; }));
		if (state.mode === 'line' && state.lineSig === sig) return;
		state.lineSig = sig;
		state.mode = 'line';
		state.barSig = null;
		if (showBar) {
			hideHover();
			hoverBg = showBar = null;
		}
		state.samples = samples;
		state.seconds = seconds;
		svg.setAttribute('aria-label', '最近 ' + (seconds / 60) + ' 分钟上下行流量曲线');

		areaLayer.replaceChildren();
		lineLayer.replaceChildren();

		var valid = samples.filter(function(s) { return s.rx != null; });
		if (!valid.length) {
			gridLayer.replaceChildren();
			axisLayer.replaceChildren();
			lineAxisSig = null;
			clockLabels = [];
			var emptyText = svgNode('text', { x: width / 2, y: height / 2, 'font-size': 13, 'text-anchor': 'middle', fill: 'var(--mf-muted)' });
			emptyText.textContent = '正在采集流量…';
			axisLayer.appendChild(emptyText);
			hideHover();
			return;
		}

		var end = samples[samples.length - 1].time;
		var start = end - seconds;
		var inWindow = valid.filter(function(s) { return s.time >= start; });
		var peakBytes = inWindow.length
			? Math.max.apply(null, inWindow.map(function(s) { return Math.max(s.rx || 0, s.tx || 0); }))
			: 0;
		var peakMbps = peakBytes * 8 / 1e6;
		var max = peakMbps <= 0.5 ? 1
			: peakMbps <= 2 ? 2
			: peakMbps <= 5 ? 5
			: peakMbps <= 10 ? 10
			: peakMbps <= 100 ? Math.ceil(peakMbps / 10) * 10
			: peakMbps <= 400 ? Math.ceil(peakMbps / 40) * 40
			: Math.ceil(peakMbps / 100) * 100;

		state.start = start;
		state.samples = inWindow.slice().sort(function(a, b) { return a.time - b.time; });
		state.max = max;
		setAxisLeft(max >= 1000 ? 62 : (max >= 100 ? 65 : 58));

		// Rebuild the static grid and Y labels only when the scale changes.
		var axisSig = max + '|' + X0;
		if (lineAxisSig !== axisSig) {
			lineAxisSig = axisSig;
			gridLayer.replaceChildren();
			axisLayer.replaceChildren();
			clockLabels = [];
			for (var i = 0; i < 5; i++) {
				var y = Y0 + (i / 4) * H;
				gridLayer.appendChild(svgNode('line', {
					x1: X0,
					x2: X1,
					y1: y.toFixed(1),
					y2: y.toFixed(1),
					stroke: 'var(--mf-border)',
					'stroke-dasharray': i === 4 ? '' : '3,3',
					'stroke-width': 1
				}));
				var labelVal = max * (1 - i / 4);
				var labelText;
				if (labelVal >= 1000) {
					var gbps = labelVal / 1000;
					labelText = (gbps >= 10 ? Math.round(gbps) : gbps.toFixed(1).replace(/\.0$/, '')) + ' Gbps';
				} else {
					labelText = (max <= 2 ? labelVal.toFixed(1) : Math.round(labelVal)) + ' Mbps';
				}
				var t = svgNode('text', { x: X0 - 8, y: (y + 4).toFixed(1), 'font-size': 11, 'text-anchor': 'end', fill: 'var(--mf-muted)' });
				t.textContent = labelText;
				axisLayer.appendChild(t);
			}
		}

		// Split into continuous segments and render area + stroke
		var gapLimit = Math.max(15, seconds / 20);
		['rx', 'tx'].forEach(function(key) {
			var segments = [];
			var seg = [];
			samples.forEach(function(s) {
				if (s.time < start || s[key] == null) {
					if (seg.length) {
						segments.push(seg);
						seg = [];
					}
					return;
				}
				if (seg.length && (s.time - seg[seg.length - 1].time) > gapLimit) {
					segments.push(seg);
					seg = [];
				}
				seg.push(s);
			});
			if (seg.length)
				segments.push(seg);

			segments.forEach(function(pts) {
				var lineD = '';
				var firstX = 0, lastX = 0;
				pts.forEach(function(s, idx) {
					var x = X0 + ((s.time - start) / seconds) * W;
					var y = calcY(s[key]);
					if (idx === 0)
						firstX = x;
					lastX = x;
					lineD += (idx === 0 ? 'M' : 'L') + x.toFixed(1) + ',' + y.toFixed(1);
				});
				if (pts.length >= 2) {
					var areaD = lineD + 'L' + lastX.toFixed(1) + ',' + Y1 + 'L' + firstX.toFixed(1) + ',' + Y1 + 'Z';
					areaLayer.appendChild(svgNode('path', {
						d: areaD,
						fill: key === 'rx' ? 'url(#mf-grad-down)' : 'url(#mf-grad-up)'
					}));
				}
				lineLayer.appendChild(svgNode('path', {
					d: lineD,
					fill: 'none',
					stroke: key === 'rx' ? 'var(--mf-line-down)' : 'var(--mf-line-up)',
					'stroke-width': compact ? 1.65 : 2.15,
					'stroke-linejoin': 'round',
					'stroke-linecap': 'round'
				}));
			});
		});

		// X-axis clock labels
		var ticks = width < 290 ? 2 : compact ? 3 : 5;
		for (var k = 0; k <= ticks; k++) {
			var txPos = X0 + (k / ticks) * W;
			var ts = Math.round(start + (k / ticks) * seconds);
			var anchor = k === 0 ? 'start' : (k === ticks ? 'end' : 'middle');
			var xLabel = clockLabels[k];
			if (!xLabel) {
				xLabel = svgNode('text', {
					x: txPos.toFixed(1), y: height - 6, 'font-size': 11,
					'text-anchor': anchor, fill: 'var(--mf-muted)'
				});
				clockLabels[k] = xLabel;
				axisLayer.appendChild(xLabel);
			}
			dom.setText(xLabel, formatClock(ts, false));
		}

		if (state.hoverX != null)
			updateHover(state.hoverX);
		else if (selectedIndex != null && state.samples.length) {
			selectedIndex = Math.min(selectedIndex, state.samples.length - 1);
			showPoint(state.samples[selectedIndex]);
		}
	}

	return {
		update: update, updateBars: updateBars,
		destroy: function() {
			destroyed = true;
			if (resize) resize.disconnect();
			currentData = null;
			hideHover();
			state.samples = [];
		}
	};
}

return baseclass.extend({
	createTrafficChart: createTrafficChart,
	createSparkline: createSparkline
});
