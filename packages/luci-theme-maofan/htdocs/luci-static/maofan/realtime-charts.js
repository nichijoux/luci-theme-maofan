(function() {
	'use strict';
	if (window.__mfRealtimeChartsInit) return;
	window.__mfRealtimeChartsInit = true;

	const root = document.documentElement;
	const instances = [];
	const PALETTES = {
		light: { red: '#ef4444', orange: '#e67e22', amber: '#f59e0b', cyan: '#18a3ba', green: '#1d8f4c', purple: '#7c3aed', blue: '#2563eb' },
		dark:  { red: '#f87171', orange: '#f39c4b', amber: '#fbbf24', cyan: '#3ccae0', green: '#52dc8b', purple: '#a78bfa', blue: '#60a5fa' }
	};
	const FALLBACK_KEYS = ['cyan', 'orange', 'green', 'red', 'purple', 'blue'];
	const SERIES_META = {
		load01: ['red', '1 分钟负载'], load05: ['amber', '5 分钟负载'], load15: ['cyan', '15 分钟负载'],
		rx: ['orange', '入站'], tx: ['cyan', '出站'],
		rssi: ['cyan', '信号'], noise: ['red', '噪声'], rate: ['green', 'PHY 速率'],
		tcp: ['cyan', 'TCP'], udp: ['green', 'UDP'], other: ['amber', '其他']
	};
	const RATE_TIERS = {
		bitrate:  [[1e9, 2, ' Gbit/s'], [1e6, 2, ' Mbit/s'], [1e3, 1, ' kbit/s'], [1, 0, ' bit/s']],
		byterate: [[1e9, 2, ' GB/s'],   [1e6, 2, ' MB/s'],   [1e3, 1, ' KB/s'],   [1, 0, ' B/s']]
	};
	const TICK_TIERS = {
		bitrate:  [[1e9, 1, 'G'], [1e6, 1, 'M'], [1e3, 0, 'k'], [1, 0, 'b']],
		byterate: [[1e6, 1, 'MB'], [1e3, 0, 'KB'], [1, 0, 'B']]
	};

	const isDark = () => root.getAttribute('data-darkmode') === 'true';
	const cssVar = (name, fb) => { try { return getComputedStyle(root).getPropertyValue(name).trim() || fb; } catch { return fb; } };
	const mkEl = (tag, cls, text, children) => {
		const n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text != null) n.textContent = text;
		if (children) children.forEach(c => { if (c) n.appendChild(c); });
		return n;
	};
	const hexToRgba = (hex, a) => {
		let h = String(hex || '#18a3ba').replace('#', '').trim();
		if (h.length === 3) h = h.replace(/./g, '$&$&');
		return `rgba(${parseInt(h.slice(0, 2), 16) || 24}, ${parseInt(h.slice(2, 4), 16) || 163}, ${parseInt(h.slice(4, 6), 16) || 186}, ${a})`;
	};
	const getSeriesColor = (id, idx, dark) => {
		const pal = PALETTES[dark ? 'dark' : 'light'];
		return pal[SERIES_META[id]?.[0]] || pal[FALLBACK_KEYS[idx % FALLBACK_KEYS.length]];
	};
	const makeFill = (color, dark) => ctx => {
		const area = ctx.chart.chartArea;
		if (!area) return hexToRgba(color, 0.14);
		const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
		g.addColorStop(0, hexToRgba(color, dark ? 0.26 : 0.20));
		g.addColorStop(1, hexToRgba(color, 0.01));
		return g;
	};

	function parseLabelValue(text) {
		const s = String(text || '').trim().replace(/\s*\([^)]*\)\s*$/, '').trim();
		const m = s && s.match(/^([+-]?\d+(?:\.\d+)?)\s*(.*)$/);
		if (!m) return null;
		const num = parseFloat(m[1]);
		if (!Number.isFinite(num)) return null;
		const unit = (m[2] || '').trim();
		const rate = unit.match(/^([kKmMgGtT]?)(i?)(B|b|bit)(?:\/s|ps)$/);
		if (rate) {
			const power = rate[1] ? 'kmgt'.indexOf(rate[1].toLowerCase()) + 1 : 0;
			return { value: num * Math.pow(rate[2] ? 1024 : 1000, power), kind: rate[3] === 'B' ? 'byterate' : 'bitrate', unit, decimals: 2 };
		}
		if (/^dBm$/i.test(unit)) return { value: num, kind: 'dbm', unit: 'dBm', decimals: 0 };
		const dot = m[1].indexOf('.');
		return { value: num, kind: unit ? 'unit' : 'number', unit, decimals: dot !== -1 ? m[1].length - dot - 1 : 0 };
	}

	function formatScalar(val, scaleInfo, isTick) {
		if (val == null || !Number.isFinite(val)) return isTick ? '' : '—';
		const kind = scaleInfo?.kind || 'number';
		const tiers = (isTick ? TICK_TIERS : RATE_TIERS)[kind];
		if (tiers) {
			const abs = Math.abs(val);
			if (isTick && abs === 0) return '0';
			const [div, dec, suf] = tiers.find(([d], i) => abs >= d || i === tiers.length - 1);
			return (dec ? (val / div).toFixed(dec) : Math.round(val / div)) + suf;
		}
		if (kind === 'dbm') return `${Math.round(val)} dBm`;
		const dec = scaleInfo?.decimals > 0 ? Math.min(2, scaleInfo.decimals) : 0;
		const txt = dec > 0 ? val.toFixed(dec) : String(Math.round(val));
		return scaleInfo?.unit ? `${txt} ${scaleInfo.unit}` : txt;
	}
	const formatValue = (val, scaleInfo) => formatScalar(val, scaleInfo, false);
	const formatAxisTick = (val, scaleInfo) => formatScalar(val, scaleInfo, true);

	const formatTimeAgo = sec => {
		const s = Math.max(0, Math.round(sec));
		if (s <= 2) return '刚刚';
		if (s < 60) return `${s} 秒前`;
		const m = Math.floor(s / 60), rem = s % 60;
		return rem === 0 ? `${m} 分钟前` : `${m} 分 ${rem} 秒前`;
	};
	const formatTimeAxis = sec => {
		const s = Math.max(0, Math.round(sec));
		return s <= 2 ? '现在' : (s < 60 ? `-${s}s` : `-${Math.round(s / 60)}m`);
	};

	function parsePolylinePoints(str, svgHeight) {
		if (!str) return [];
		const pts = [];
		let prevX = -Infinity;
		for (const tok of String(str).trim().split(/\s+/)) {
			const [sx, sy] = tok.split(',');
			const x = parseFloat(sx), y = parseFloat(sy);
			if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
			if (x < prevX - 0.5) break;
			prevX = x;
			pts.push({ x, y });
		}
		if (pts.length >= 2 && Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x) < 1 && pts[pts.length - 1].y >= svgHeight - 3) pts.pop();
		if (pts.length >= 2 && Math.abs(pts[0].x - pts[1].x) < 1 && pts[0].y >= svgHeight - 3) pts.shift();
		return pts;
	}

	function detectScale(svg, svgHeight) {
		const [p75, p50, p25] = ['#label_75', '#label_50', '#label_25'].map(id => parseLabelValue(svg.querySelector(id)?.textContent || ''));
		const ref = p75 || p50 || p25, h = Math.max(1, svgHeight);
		if (!ref) return { kind: 'number', unit: '', decimals: 2, isDbm: false, minVal: 0, maxVal: 1, yToValue: y => Math.max(0, 1 - y / h) };
		if (ref.kind === 'dbm' || p75?.value < 0 || p25?.value < 0) {
			if (p75 && p25 && p75.value !== p25.value) {
				const slope = (p25.value - p75.value) / (0.5 * svgHeight);
				const vTop = p75.value - slope * (0.25 * svgHeight), vBot = p75.value + slope * (0.75 * svgHeight);
				return { kind: 'dbm', unit: 'dBm', decimals: 0, isDbm: true,
					minVal: Math.min(vTop, vBot), maxVal: Math.max(vTop, vBot),
					yToValue: y => p75.value + slope * (y - 0.25 * svgHeight) };
			}
			return { kind: 'dbm', unit: 'dBm', decimals: 0, isDbm: true, minVal: -100, maxVal: -20, yToValue: y => -20 - 80 * (y / h) };
		}
		const yTop = p75?.value > 0 ? p75.value / 0.75 : p50?.value > 0 ? p50.value / 0.50 : p25?.value > 0 ? p25.value / 0.25 : 1;
		return { kind: ref.kind, unit: ref.unit, decimals: ref.decimals, isDbm: false, minVal: 0, maxVal: yTop,
			yToValue: y => Math.max(0, yTop * (1 - y / h)) };
	}

	function detectTimeWindowSec(svg, scaleCaption) {
		let maxMin = 0;
		svg.querySelectorAll('text').forEach(t => {
			if ((t.id || '').startsWith('label_')) return;
			const m = (t.textContent || '').trim().match(/^(\d+)\s*m$/i);
			if (m) maxMin = Math.max(maxMin, parseInt(m[1], 10));
		});
		if (maxMin > 0) return maxMin * 60;
		const cm = scaleCaption?.match(/(\d+)\s*(?:分钟|minute)/i);
		return cm ? parseInt(cm[1], 10) * 60 : 180;
	}

	function findSibling(box, maxHops, test) {
		for (let cur = box.nextElementSibling, h = 0; cur && h < maxHops; cur = cur.nextElementSibling, h++) {
			const hit = test(cur);
			if (hit) return hit;
		}
		return null;
	}

	function extractLabelsAndStyleTable(table, seriesIds, dark) {
		const labels = {};
		if (!table) return labels;
		table.classList.add('mf-rt-stats');
		let idx = 0;
		table.querySelectorAll('.tr, tr').forEach(row => {
			const strong = row.querySelector('strong[style*="border"], strong');
			if (!strong) return;
			const raw = (strong.textContent || '').replace(/[:：]\s*$/, '').trim(), sid = seriesIds[idx];
			if (sid && raw) {
				labels[sid] = raw;
				strong.classList.add('mf-rt-stat-label');
				strong.style.setProperty('--mf-rt-dot', getSeriesColor(sid, idx, dark));
				strong.dataset.mfSeriesId = sid;
				strong.dataset.mfSeriesIdx = String(idx);
			}
			idx++;
		});
		return labels;
	}

	const crosshairPlugin = {
		id: 'mfCrosshair',
		afterDatasetsDraw(chart) {
			const active = chart.tooltip?.getActiveElements?.() || [], area = chart.chartArea;
			if (!active.length || !area) return;
			const x = active[0].element.x;
			if (x < area.left || x > area.right) return;
			const ctx = chart.ctx;
			ctx.save(); ctx.beginPath(); ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
			ctx.strokeStyle = isDark() ? 'rgba(152, 162, 179, 0.42)' : 'rgba(110, 119, 129, 0.36)';
			ctx.moveTo(x, area.top); ctx.lineTo(x, area.bottom); ctx.stroke(); ctx.restore();
		}
	};

	const isRealtimeGraphSvg = svg =>
		svg && svg.tagName.toLowerCase() === 'svg' && !svg._mfChartBound
		&& !svg.closest('.mf-dashboard') && !svg.closest('.mf-luci-ico') && !svg.closest('.mf-select')
		&& !!(svg.querySelector('polyline[id]') && (svg.querySelector('#label_75') || svg.querySelector('#label_50') || svg.querySelector('#label_25')));

	function enhanceRealtimeSvg(svg) {
		if (!window.Chart || !isRealtimeGraphSvg(svg) || !svg.parentElement) return;
		const box = svg.parentElement;
		svg._mfChartBound = true;
		const polylines = [...svg.querySelectorAll('polyline[id]')];
		if (!polylines.length) return;

		const seriesIds = polylines.map(p => p.id);
		const statsTable = findSibling(box, 4, n => (n.classList?.contains('table') || n.tagName === 'TABLE') ? n : null);
		const scaleNote = findSibling(box, 3, n => {
			const s = n.querySelector?.('#scale, small');
			if (s?.textContent.trim()) return { wrap: n, el: s };
			return n.tagName === 'SMALL' && n.textContent.trim() ? { wrap: n, el: n } : null;
		});

		// Preserve LuCI DOM invariants: box stays unmoved, svg stays box.firstChild, overlay appends after svg.
		box.classList.add('mf-rt-stage-box');
		svg.classList.add('mf-rt-svg-live');

		const canvas = mkEl('canvas');
		const legendWrap = mkEl('div', 'mf-rt-legend');
		const liveText = mkEl('span', 'mf-rt-live-text', scaleNote ? scaleNote.el.textContent.replace(/^\(|\)$/g, '').trim() : '实时刷新');
		const overlay = mkEl('div', 'mf-rt-overlay', null, [
			mkEl('div', 'mf-rt-head', null, [legendWrap, mkEl('div', 'mf-rt-meta', null, [mkEl('span', 'mf-rt-live-dot'), liveText])]),
			mkEl('div', 'mf-rt-canvas-wrap', null, [canvas])
		]);
		scaleNote?.wrap?.classList.add('mf-rt-scale-hidden');
		box.appendChild(overlay);

		const labelMap = extractLabelsAndStyleTable(statsTable, seriesIds, isDark());
		let currentScale = detectScale(svg, 298), currentTimeSec = 180;
		const hiddenState = {};
		let legendButtons = [];
		const getSeriesLabel = id => labelMap[id] || SERIES_META[id]?.[1] || id.toUpperCase();

		const getThemeOpts = () => {
			const d = isDark(), muted = cssVar('--mf-muted', d ? '#98a2b3' : '#6e7781');
			return {
				grid: d ? 'rgba(152, 162, 179, 0.12)' : 'rgba(15, 23, 42, 0.07)', tick: muted,
				tipBg: d ? 'rgba(29, 32, 37, 0.96)' : 'rgba(255, 255, 255, 0.97)',
				tipBorder: cssVar('--mf-border', d ? '#2c313b' : '#e6eaf0'),
				tipTitle: muted, tipBody: cssVar('--mf-ink', d ? '#eef1f5' : '#1f2328')
			};
		};

		const t0 = getThemeOpts(), dark0 = isDark();
		const chart = new window.Chart(canvas.getContext('2d'), {
			type: 'line', plugins: [crosshairPlugin],
			data: {
				labels: [],
				datasets: seriesIds.map((id, idx) => {
					const color = getSeriesColor(id, idx, dark0);
					return {
						mfId: id, label: getSeriesLabel(id), data: [], hidden: !!hiddenState[id],
						borderColor: color, backgroundColor: makeFill(color, dark0),
						borderWidth: 2.1, fill: true, tension: 0.32, cubicInterpolationMode: 'monotone',
						pointRadius: 0, pointHoverRadius: 4.5, pointHoverBorderWidth: 2,
						pointHoverBackgroundColor: dark0 ? '#1d2025' : '#ffffff', pointHoverBorderColor: color, spanGaps: true
					};
				})
			},
			options: {
				responsive: true, maintainAspectRatio: false, animation: false,
				interaction: { mode: 'index', intersect: false },
				layout: { padding: { top: 6, right: 6, bottom: 0, left: 0 } },
				plugins: {
					legend: { display: false },
					tooltip: {
						enabled: true, backgroundColor: t0.tipBg, borderColor: t0.tipBorder, borderWidth: 1,
						titleColor: t0.tipTitle, bodyColor: t0.tipBody,
						titleFont: { size: 11, weight: '600' }, bodyFont: { size: 12, weight: '600' },
						padding: { top: 8, right: 11, bottom: 8, left: 11 }, cornerRadius: 10, boxPadding: 5, usePointStyle: true,
						callbacks: {
							title: items => {
								if (!items?.length) return '';
								const sec = items[0].parsed?.x;
								return (sec != null && Number.isFinite(sec)) ? formatTimeAgo(-sec) : (items[0].label || '');
							},
							label: ctx => ` ${ctx.dataset.label}：${formatValue(ctx.parsed?.y, currentScale)}`
						}
					}
				},
				scales: {
					x: {
						type: 'linear', min: -180, max: 0,
						grid: { display: true, color: t0.grid, drawTicks: false }, border: { display: false },
						ticks: { color: t0.tick, font: { size: 11 }, padding: 8, stepSize: 60, callback: v => formatTimeAxis(-v) }
					},
					y: {
						min: 0, suggestedMax: 1,
						grid: { color: t0.grid, drawTicks: false }, border: { display: false },
						ticks: { color: t0.tick, font: { size: 11 }, padding: 8, maxTicksLimit: 5, callback: v => formatAxisTick(v, currentScale) }
					}
				}
			}
		});

		function renderLegendButtons() {
			const d = isDark();
			legendWrap.textContent = '';
			legendButtons = seriesIds.map((id, idx) => {
				const dot = mkEl('span', 'mf-rt-leg-dot');
				dot.style.background = getSeriesColor(id, idx, d);
				const btn = mkEl('button', 'mf-rt-leg-btn' + (hiddenState[id] ? ' is-off' : ''), null, [dot, mkEl('span', null, getSeriesLabel(id))]);
				btn.type = 'button'; btn.title = '点击切换显示/隐藏';
				btn.addEventListener('click', () => {
					if (destroyed) return;
					hiddenState[id] = !hiddenState[id];
					btn.classList.toggle('is-off', !!hiddenState[id]);
					chart.setDatasetVisibility(idx, !hiddenState[id]);
					if (isVisible()) chart.update('none'); else dirty = true;
				});
				legendWrap.appendChild(btn);
				return { btn, dot, id, idx };
			});
		}
		renderLegendButtons();

		let destroyed = false, dirty = true, themeDirty = false, intersecting = true, pendingFrame = null, lastSvgSig = '';
		const observers = [];

		const getSvgSignature = () => [
			...polylines.map(p => p.getAttribute('points') || ''),
			...['#label_75', '#label_50', '#label_25'].map(id => svg.querySelector(id)?.textContent || ''),
			...(scaleNote?.el ? [scaleNote.el.textContent || ''] : [])
		].join('|');

		function detectBaselineHeight(fb) {
			for (const pl of polylines) {
				const [sx, sy] = ((pl.getAttribute('points') || '').trim().split(/\s+/, 1)[0] || '').split(',');
				const y0 = parseFloat(sy);
				if (parseFloat(sx) === 0 && Number.isFinite(y0) && y0 >= 100 && y0 <= 1000) return y0;
			}
			return fb;
		}

		function isVisible() {
			if (document.hidden || !intersecting || box.offsetWidth <= 0 || !box.getClientRects().length) return false;
			const s = getComputedStyle(box);
			return s.visibility !== 'hidden' && s.visibility !== 'collapse' && s.display !== 'none';
		}

		function applyTheme() {
			if (destroyed) return;
			if (!isVisible()) { themeDirty = dirty = true; return; }
			const d = isDark(), t = getThemeOpts(), sc = chart.options.scales, tip = chart.options.plugins.tooltip;
			sc.x.grid.color = sc.y.grid.color = t.grid;
			sc.x.ticks.color = sc.y.ticks.color = t.tick;
			Object.assign(tip, { backgroundColor: t.tipBg, borderColor: t.tipBorder, titleColor: t.tipTitle, bodyColor: t.tipBody });
			chart.data.datasets.forEach((ds, idx) => {
				const color = getSeriesColor(ds.mfId, idx, d);
				ds.borderColor = ds.pointHoverBorderColor = color;
				ds.pointHoverBackgroundColor = d ? '#1d2025' : '#ffffff';
				ds.backgroundColor = makeFill(color, d);
			});
			legendButtons.forEach(it => { it.dot.style.background = getSeriesColor(it.id, it.idx, d); });
			statsTable?.querySelectorAll('.mf-rt-stat-label[data-mf-series-id]').forEach(el => {
				el.style.setProperty('--mf-rt-dot', getSeriesColor(el.dataset.mfSeriesId, parseInt(el.dataset.mfSeriesIdx || '0', 10), d));
			});
			chart.update('none');
		}

		function syncFromSvg() {
			pendingFrame = null;
			if (destroyed) return;
			if (!document.body.contains(svg)) { destroy(); return; }
			if (!isVisible()) return;
			dirty = false;
			if (themeDirty) { themeDirty = false; applyTheme(); }
			chart.resize();

			const svgW = Math.max(100, (box.offsetWidth || svg.getBoundingClientRect().width || svg.clientWidth || 600) - 2);
			const svgH = detectBaselineHeight(298);
			lastSvgSig = getSvgSignature();
			const captionTxt = scaleNote ? scaleNote.el.textContent.trim() : '';
			if (captionTxt) liveText.textContent = captionTxt.replace(/^\(|\)$/g, '').trim();
			currentScale = detectScale(svg, svgH);
			currentTimeSec = detectTimeWindowSec(svg, captionTxt);

			const freshLabels = extractLabelsAndStyleTable(statsTable, seriesIds, isDark());
			let labelsChanged = false;
			seriesIds.forEach((id, idx) => {
				if (freshLabels[id] && freshLabels[id] !== labelMap[id]) {
					labelMap[id] = chart.data.datasets[idx].label = freshLabels[id];
					labelsChanged = true;
				}
			});
			if (labelsChanged) renderLegendButtons();

			chart.options.scales.x.min = -currentTimeSec;
			chart.options.scales.x.max = 0;
			chart.options.scales.x.ticks.stepSize = currentTimeSec >= 120 ? 60 : 30;
			chart.options.scales.y.min = currentScale.isDbm ? Math.floor(currentScale.minVal / 10) * 10 : 0;
			chart.options.scales.y.max = currentScale.isDbm ? Math.ceil(currentScale.maxVal / 10) * 10 : (currentScale.maxVal > 0 ? currentScale.maxVal : 1);

			const parsed = polylines.map(pl => parsePolylinePoints(pl.getAttribute('points'), svgH));
			const denom = Math.max(1, parsed.reduce((acc, pts) => (pts.length && pts[pts.length - 1].x > acc ? pts[pts.length - 1].x : acc), svgW));
			parsed.forEach((pts, idx) => {
				const mapped = pts.map(p => ({ x: -(1 - Math.min(1, Math.max(0, p.x / denom))) * currentTimeSec, y: currentScale.yToValue(p.y) }));
				chart.data.datasets[idx].data = mapped;
				chart.data.datasets[idx].pointRadius = mapped.length <= 2 ? 3 : 0;
			});
			chart.update('none');
		}

		const scheduleSync = () => {
			if (destroyed) return;
			dirty = true;
			if (pendingFrame === null && isVisible()) pendingFrame = requestAnimationFrame(syncFromSvg);
		};
		const watch = (obs, target, opts) => { observers.push(obs); obs.observe(target, opts); };
		watch(new MutationObserver(scheduleSync), svg, { attributes: true, attributeFilter: ['points', 'd'], childList: true, characterData: true, subtree: true });
		if (scaleNote?.el) watch(new MutationObserver(scheduleSync), scaleNote.el, { childList: true, characterData: true, subtree: true });
		if (typeof ResizeObserver === 'function') watch(new ResizeObserver(scheduleSync), box);
		if (typeof IntersectionObserver === 'function') {
			watch(new IntersectionObserver(entries => {
				if (destroyed) return;
				intersecting = entries[entries.length - 1].isIntersecting;
				if (intersecting) scheduleSync();
			}), box);
		}
		const fallbackTimer = setInterval(() => {
			if (!document.body.contains(svg)) { destroy(); return; }
			if (isVisible() && (dirty || getSvgSignature() !== lastSvgSig)) scheduleSync();
		}, 1500);

		function destroy() {
			if (destroyed) return;
			destroyed = true;
			observers.forEach(o => o.disconnect());
			clearInterval(fallbackTimer);
			if (pendingFrame !== null) { cancelAnimationFrame(pendingFrame); pendingFrame = null; }
			chart.destroy();
			overlay.parentNode?.removeChild(overlay);
			svg.classList.remove('mf-rt-svg-live');
			box.classList.remove('mf-rt-stage-box');
			scaleNote?.wrap?.classList.remove('mf-rt-scale-hidden');
			delete svg._mfChartBound;
			const idx = instances.indexOf(instance);
			if (idx !== -1) instances.splice(idx, 1);
		}

		const instance = {
			svg, chart, applyTheme, sync: scheduleSync, destroy,
			affectedBy: n => {
				if (n && n.nodeType !== 1) n = n.parentElement;
				return n && (n.contains(box) || svg.contains(n) || statsTable?.contains(n) || scaleNote?.el.contains(n));
			}
		};
		instances.push(instance);
		scheduleSync();
	}

	function discover(node) {
		if (!node || node.nodeType !== 1 || !document.body.contains(node) || node.closest('.mf-rt-overlay')) return;
		const owner = node.closest('svg');
		if (owner) enhanceRealtimeSvg(owner);
		node.querySelectorAll('svg').forEach(enhanceRealtimeSvg);
	}

	function handleMutations(mutations, roots) {
		instances.slice().forEach(inst => { if (!document.body.contains(inst.svg)) inst.destroy(); });
		const candidates = [];
		const add = n => { if (n && n.nodeType === 1 && !candidates.includes(n)) candidates.push(n); };
		mutations.forEach(m => {
			if (m.type === 'childList') {
				Array.from(m.addedNodes || []).forEach(add);
				if (m.target?.nodeType === 1) add(m.target.closest('svg'));
			} else {
				const el = m.target && (m.target.nodeType === 1 ? m.target : m.target.parentElement);
				if (el) add(el.closest('svg'));
			}
		});
		if (!mutations.length) (roots || []).forEach(add);
		candidates.filter(n => !candidates.some(o => o !== n && o.contains(n))).forEach(discover);
		instances.forEach(inst => {
			const hit = mutations.length ? mutations.some(m => inst.affectedBy(m.target)) : (roots || []).some(inst.affectedBy);
			if (hit) inst.sync();
		});
	}

	let discoveryObserver = null;
	document.addEventListener('mf:luci-mutations', ev => {
		if (discoveryObserver) { discoveryObserver.disconnect(); discoveryObserver = null; }
		const d = ev.detail || {};
		handleMutations(Array.from(d.mutations || []), d.roots || []);
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) instances.slice().forEach(i => document.body.contains(i.svg) ? i.sync() : i.destroy());
	});
	if (typeof MutationObserver === 'function') {
		new MutationObserver(() => instances.forEach(i => i.applyTheme())).observe(root, { attributes: true, attributeFilter: ['data-darkmode'] });
		if (document.body) {
			discoveryObserver = new MutationObserver(m => handleMutations(m, []));
			discoveryObserver.observe(document.body, { childList: true, subtree: true });
		}
	}
	discover(document.getElementById('maincontent') || document.body);
})();
