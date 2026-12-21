(function() {
	'use strict';

	if (window.__mfRealtimeChartsInit)
		return;
	window.__mfRealtimeChartsInit = true;

	var root = document.documentElement;
	var instances = [];

	function isDark() {
		return root.getAttribute('data-darkmode') === 'true';
	}

	function cssVar(name, fallback) {
		try {
			var v = getComputedStyle(root).getPropertyValue(name);
			return (v && v.trim()) || fallback;
		} catch (e) {
			return fallback;
		}
	}

	function getPalette(dark) {
		return {
			red: dark ? '#f87171' : '#ef4444',
			orange: dark ? '#f39c4b' : '#e67e22',
			amber: dark ? '#fbbf24' : '#f59e0b',
			cyan: dark ? '#3ccae0' : '#18a3ba',
			green: dark ? '#52dc8b' : '#1d8f4c',
			purple: dark ? '#a78bfa' : '#7c3aed',
			blue: dark ? '#60a5fa' : '#2563eb'
		};
	}

	function hexToRgba(hex, alpha) {
		var h = String(hex || '#18a3ba').replace('#', '').trim();
		if (h.length === 3)
			h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
		var r = parseInt(h.slice(0, 2), 16) || 24;
		var g = parseInt(h.slice(2, 4), 16) || 163;
		var b = parseInt(h.slice(4, 6), 16) || 186;
		return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
	}

	var SERIES_META = {
		load01: { colorKey: 'red', fallbackLabel: '1 分钟负载' },
		load05: { colorKey: 'amber', fallbackLabel: '5 分钟负载' },
		load15: { colorKey: 'cyan', fallbackLabel: '15 分钟负载' },
		rx: { colorKey: 'orange', fallbackLabel: '入站' },
		tx: { colorKey: 'cyan', fallbackLabel: '出站' },
		rssi: { colorKey: 'cyan', fallbackLabel: '信号' },
		noise: { colorKey: 'red', fallbackLabel: '噪声' },
		rate: { colorKey: 'green', fallbackLabel: 'PHY 速率' },
		tcp: { colorKey: 'cyan', fallbackLabel: 'TCP' },
		udp: { colorKey: 'green', fallbackLabel: 'UDP' },
		other: { colorKey: 'amber', fallbackLabel: '其他' }
	};

	function getSeriesColor(id, index, dark) {
		var pal = getPalette(dark);
		var meta = SERIES_META[id];
		if (meta && pal[meta.colorKey])
			return pal[meta.colorKey];
		var fallbackOrder = [pal.cyan, pal.orange, pal.green, pal.red, pal.purple, pal.blue];
		return fallbackOrder[index % fallbackOrder.length];
	}

	// Parse LuCI Y-axis label text into { value, unitKind, baseUnit, raw }
	function parseLabelValue(text) {
		var s = String(text || '').trim();
		if (!s)
			return null;
		// Strip secondary unit in parentheses, e.g. "75.00 kbit/s (9.38 kB/s)"
		s = s.replace(/\s*\([^)]*\)\s*$/, '').trim();
		var m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*(.*)$/);
		if (!m)
			return null;
		var num = parseFloat(m[1]);
		if (!Number.isFinite(num))
			return null;
		var unit = (m[2] || '').trim();

		// Prefix spelling may vary, but B (bytes) and b (bits) stay distinct.
		var rate = unit.match(/^([kKmMgGtT]?)(i?)(B|b|bit)(?:\/s|ps)$/);
		if (rate) {
			var power = rate[1] ? 'kmgt'.indexOf(rate[1].toLowerCase()) + 1 : 0;
			return { value: num * Math.pow(rate[2] ? 1024 : 1000, power), kind: rate[3] === 'B' ? 'byterate' : 'bitrate', unit: unit, decimals: 2 };
		}
		if (/^dBm$/i.test(unit))
			return { value: num, kind: 'dbm', unit: 'dBm', decimals: 0 };

		var dec = m[1].indexOf('.') !== -1 ? (m[1].length - m[1].indexOf('.') - 1) : 0;
		return { value: num, kind: unit ? 'unit' : 'number', unit: unit, decimals: dec };
	}

	function formatValue(val, scaleInfo) {
		if (val == null || !Number.isFinite(val))
			return '—';
		var kind = scaleInfo ? scaleInfo.kind : 'number';
		if (kind === 'bitrate') {
			var a = Math.abs(val);
			if (a >= 1e9) return (val / 1e9).toFixed(2) + ' Gbit/s';
			if (a >= 1e6) return (val / 1e6).toFixed(2) + ' Mbit/s';
			if (a >= 1e3) return (val / 1e3).toFixed(1) + ' kbit/s';
			return Math.round(val) + ' bit/s';
		}
		if (kind === 'byterate') {
			var b = Math.abs(val);
			if (b >= 1e9) return (val / 1e9).toFixed(2) + ' GB/s';
			if (b >= 1e6) return (val / 1e6).toFixed(2) + ' MB/s';
			if (b >= 1e3) return (val / 1e3).toFixed(1) + ' KB/s';
			return Math.round(val) + ' B/s';
		}
		if (kind === 'dbm')
			return Math.round(val) + ' dBm';

		var dec = (scaleInfo && scaleInfo.decimals > 0) ? Math.min(2, scaleInfo.decimals) : 0;
		var txt = dec > 0 ? val.toFixed(dec) : String(Math.round(val));
		return scaleInfo && scaleInfo.unit ? (txt + ' ' + scaleInfo.unit) : txt;
	}

	function formatAxisTick(val, scaleInfo) {
		if (val == null || !Number.isFinite(val))
			return '';
		var kind = scaleInfo ? scaleInfo.kind : 'number';
		if (kind === 'bitrate') {
			var a = Math.abs(val);
			if (a === 0) return '0';
			if (a >= 1e9) return (val / 1e9).toFixed(1) + 'G';
			if (a >= 1e6) return (val / 1e6).toFixed(1) + 'M';
			if (a >= 1e3) return Math.round(val / 1e3) + 'k';
			return Math.round(val) + 'b';
		}
		if (kind === 'byterate') {
			var b = Math.abs(val);
			if (b === 0) return '0';
			if (b >= 1e6) return (val / 1e6).toFixed(1) + 'MB';
			if (b >= 1e3) return Math.round(val / 1e3) + 'KB';
			return Math.round(val) + 'B';
		}
		if (kind === 'dbm')
			return Math.round(val) + ' dBm';
		var dec = (scaleInfo && scaleInfo.decimals > 0) ? Math.min(2, scaleInfo.decimals) : 0;
		var txt = dec > 0 ? val.toFixed(dec) : String(Math.round(val));
		return scaleInfo && scaleInfo.unit ? (txt + ' ' + scaleInfo.unit) : txt;
	}

	function formatTimeAgo(sec) {
		var s = Math.max(0, Math.round(sec));
		if (s <= 2)
			return '刚刚';
		if (s < 60)
			return s + ' 秒前';
		var m = Math.floor(s / 60);
		var rem = s % 60;
		return rem === 0 ? (m + ' 分钟前') : (m + ' 分 ' + rem + ' 秒前');
	}

	function formatTimeAxis(sec) {
		var s = Math.max(0, Math.round(sec));
		if (s <= 2)
			return '现在';
		if (s < 60)
			return '-' + s + 's';
		var m = Math.round(s / 60);
		return '-' + m + 'm';
	}

	function parsePolylinePoints(str, svgHeight) {
		if (!str)
			return [];
		var tokens = String(str).trim().split(/\s+/);
		var pts = [];
		var prevX = -Infinity;
		for (var i = 0; i < tokens.length; i++) {
			var parts = tokens[i].split(',');
			if (parts.length < 2)
				continue;
			var x = parseFloat(parts[0]);
			var y = parseFloat(parts[1]);
			if (!Number.isFinite(x) || !Number.isFinite(y))
				continue;
			// Stop when LuCI appends closing polygon corner back to x=0
			if (x < prevX - 0.5)
				break;
			prevX = x;
			pts.push({ x: x, y: y });
		}
		// Strip closing vertical drop corner at right edge (width, height)
		if (pts.length >= 2) {
			var last = pts[pts.length - 1];
			var prev = pts[pts.length - 2];
			if (Math.abs(last.x - prev.x) < 1 && last.y >= svgHeight - 3)
				pts.pop();
		}
		// Strip opening baseline corner at left edge (0, height) if duplicated x
		if (pts.length >= 2 && Math.abs(pts[0].x - pts[1].x) < 1 && pts[0].y >= svgHeight - 3)
			pts.shift();
		return pts;
	}

	function detectScale(svg, svgHeight) {
		var t75 = svg.querySelector('#label_75');
		var t50 = svg.querySelector('#label_50');
		var t25 = svg.querySelector('#label_25');

		var p75 = parseLabelValue(t75 ? t75.textContent : '');
		var p50 = parseLabelValue(t50 ? t50.textContent : '');
		var p25 = parseLabelValue(t25 ? t25.textContent : '');

		var ref = p75 || p50 || p25;
		if (!ref) {
			return {
				kind: 'number',
				unit: '',
				decimals: 2,
				isDbm: false,
				minVal: 0,
				maxVal: 1,
				yToValue: function(y) { return Math.max(0, 1 - y / Math.max(1, svgHeight)); }
			};
		}

		// Negative / dBm scale (e.g., wireless RSSI/noise: -40 dBm .. -100 dBm)
		if (ref.kind === 'dbm' || (p75 && p75.value < 0) || (p25 && p25.value < 0)) {
			var vTop = -20;
			var vBot = -100;
			if (p75 && p25 && p75.value !== p25.value) {
				var slope = (p25.value - p75.value) / (0.5 * svgHeight);
				vTop = p75.value - slope * (0.25 * svgHeight);
				vBot = p75.value + slope * (0.75 * svgHeight);
				return {
					kind: 'dbm',
					unit: 'dBm',
					decimals: 0,
					isDbm: true,
					minVal: Math.min(vTop, vBot),
					maxVal: Math.max(vTop, vBot),
					yToValue: function(y) {
						return p75.value + slope * (y - 0.25 * svgHeight);
					}
				};
			}
			return {
				kind: 'dbm',
				unit: 'dBm',
				decimals: 0,
				isDbm: true,
				minVal: vBot,
				maxVal: vTop,
				yToValue: function(y) {
					return vTop + (vBot - vTop) * (y / Math.max(1, svgHeight));
				}
			};
		}

		// Zero-based positive scale (Load, Bandwidth, Rate, Connections)
		var yTop = 0;
		if (p75 && p75.value > 0)
			yTop = p75.value / 0.75;
		else if (p50 && p50.value > 0)
			yTop = p50.value / 0.50;
		else if (p25 && p25.value > 0)
			yTop = p25.value / 0.25;
		else
			yTop = 1;

		return {
			kind: ref.kind,
			unit: ref.unit,
			decimals: ref.decimals,
			isDbm: false,
			minVal: 0,
			maxVal: yTop,
			yToValue: function(y) {
				var v = yTop * (1 - y / Math.max(1, svgHeight));
				return v < 0 ? 0 : v;
			}
		};
	}

	function detectTimeWindowSec(svg, scaleCaption) {
		var maxMin = 0;
		var texts = svg.querySelectorAll('text');
		for (var i = 0; i < texts.length; i++) {
			var id = texts[i].id || '';
			if (id.indexOf('label_') === 0)
				continue;
			var m = (texts[i].textContent || '').trim().match(/^(\d+)\s*m$/i);
			if (m) {
				var mins = parseInt(m[1], 10);
				if (mins > maxMin)
					maxMin = mins;
			}
		}
		if (maxMin > 0)
			return maxMin * 60;
		if (scaleCaption) {
			var cm = scaleCaption.match(/(\d+)\s*(?:分钟|minute)/i);
			if (cm)
				return parseInt(cm[1], 10) * 60;
		}
		return 180;
	}

	function findSiblingStatsTable(box) {
		var cur = box.nextElementSibling;
		var hops = 0;
		while (cur && hops < 4) {
			if (cur.classList && cur.classList.contains('table') || cur.tagName === 'TABLE')
				return cur;
			cur = cur.nextElementSibling;
			hops++;
		}
		return null;
	}

	function findScaleNote(box) {
		var cur = box.nextElementSibling;
		var hops = 0;
		while (cur && hops < 3) {
			var small = cur.querySelector ? cur.querySelector('#scale, small') : null;
			if (small && small.textContent.trim())
				return { wrap: cur, el: small };
			if (cur.tagName === 'SMALL' && cur.textContent.trim())
				return { wrap: cur, el: cur };
			cur = cur.nextElementSibling;
			hops++;
		}
		return null;
	}

	function extractLabelsAndStyleTable(table, seriesIds, dark) {
		var labels = {};
		if (!table)
			return labels;
		table.classList.add('mf-rt-stats');

		var rows = table.querySelectorAll('.tr, tr');
		var seriesIdx = 0;
		var titles = null;
		for (var r = 0; r < rows.length; r++) {
			/* Some builds provide a header and four columns, others inline label/value pairs. */
			var cells = rows[r].children;
			if (!r && cells.length === 4 && rows[r].querySelector('th, .th')) {
				titles = Array.from(cells, function(cell) { return cell.textContent.trim(); });
				rows[r].classList.add('mf-rt-titles');
				continue;
			}
			if (titles && cells.length === titles.length) {
				rows[r].classList.add('mf-rt-columns');
				for (var col = 1; col < cells.length; col++) {
					if (cells[col].dataset.mfMetric !== titles[col])
						cells[col].dataset.mfMetric = titles[col];
				}
			}
			var strong = rows[r].querySelector('strong[style*="border"], strong');
			if (!strong)
				continue;
			var rawText = (strong.textContent || '').replace(/[:：]\s*$/, '').trim();
			var sid = seriesIds[seriesIdx];
			if (sid && rawText) {
				labels[sid] = rawText;
				var color = getSeriesColor(sid, seriesIdx, dark);
				strong.classList.add('mf-rt-stat-label');
				strong.style.setProperty('--mf-rt-dot', color);
				strong.dataset.mfSeriesId = sid;
				strong.dataset.mfSeriesIdx = String(seriesIdx);
			}
			seriesIdx++;
		}
		return labels;
	}

	function updateTableDotColors(table, dark) {
		if (!table)
			return;
		var strongs = table.querySelectorAll('.mf-rt-stat-label[data-mf-series-id]');
		for (var i = 0; i < strongs.length; i++) {
			var sid = strongs[i].dataset.mfSeriesId;
			var sidx = parseInt(strongs[i].dataset.mfSeriesIdx || '0', 10);
			strongs[i].style.setProperty('--mf-rt-dot', getSeriesColor(sid, sidx, dark));
		}
	}

	// Custom Chart.js vertical hover crosshair plugin
	var crosshairPlugin = {
		id: 'mfCrosshair',
		afterDatasetsDraw: function(chart) {
			var active = chart.tooltip && chart.tooltip.getActiveElements ? chart.tooltip.getActiveElements() : [];
			if (!active || !active.length)
				return;
			var x = active[0].element.x;
			var area = chart.chartArea;
			if (!area || x < area.left || x > area.right)
				return;
			var ctx = chart.ctx;
			ctx.save();
			ctx.beginPath();
			ctx.setLineDash([3, 3]);
			ctx.lineWidth = 1;
			ctx.strokeStyle = isDark() ? 'rgba(152, 162, 179, 0.42)' : 'rgba(110, 119, 129, 0.36)';
			ctx.moveTo(x, area.top);
			ctx.lineTo(x, area.bottom);
			ctx.stroke();
			ctx.restore();
		}
	};

	function createVerticalGradient(ctx, chartArea, color, topAlpha) {
		if (!chartArea)
			return hexToRgba(color, 0.14);
		var grad = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
		grad.addColorStop(0, hexToRgba(color, topAlpha));
		grad.addColorStop(1, hexToRgba(color, 0.01));
		return grad;
	}

	function isRealtimeGraphSvg(svg) {
		if (!svg || svg.tagName.toLowerCase() !== 'svg')
			return false;
		if (svg._mfChartBound || svg.closest('.mf-dashboard') || svg.closest('.mf-luci-ico') || svg.closest('.mf-select'))
			return false;
		return !!(svg.querySelector('polyline[id]') && (svg.querySelector('#label_75') || svg.querySelector('#label_50') || svg.querySelector('#label_25')));
	}

	function enhanceRealtimeSvg(svg) {
		if (!window.Chart || !isRealtimeGraphSvg(svg))
			return;
		var box = svg.parentElement;
		if (!box)
			return;

		svg._mfChartBound = true;
		var polylines = Array.from(svg.querySelectorAll('polyline[id]'));
		if (!polylines.length)
			return;

		var seriesIds = polylines.map(function(p) { return p.id; });
		var statsTable = findSiblingStatsTable(box);
		var scaleNote = findScaleNote(box);

		// Keep ALL LuCI DOM invariants 100% intact:
		// - box stays unmoved (tab.firstElementChild / nextElementSibling untouched)
		// - svg stays in-place as box.firstChild & box.firstElementChild (svg.parentNode === box)
		// - overlay (header + Chart.js canvas) is appended AFTER svg inside box
		box.classList.add('mf-rt-stage-box');
		svg.classList.add('mf-rt-svg-live');

		var overlay = document.createElement('div');
		overlay.className = 'mf-rt-overlay';

		var canvasWrap = document.createElement('div');
		canvasWrap.className = 'mf-rt-canvas-wrap';
		var canvas = document.createElement('canvas');
		canvas.setAttribute('role', 'img');
		canvasWrap.appendChild(canvas);

		// Card header with interactive legend chips + live badge
		var head = document.createElement('div');
		head.className = 'mf-rt-head';
		var legendWrap = document.createElement('div');
		legendWrap.className = 'mf-rt-legend';
		var metaRight = document.createElement('div');
		metaRight.className = 'mf-rt-meta';
		var liveDot = document.createElement('span');
		liveDot.className = 'mf-rt-live-dot';
		var liveText = document.createElement('span');
		liveText.className = 'mf-rt-live-text';
		liveText.textContent = scaleNote ? scaleNote.el.textContent.replace(/^\(|\)$/g, '').trim() : '实时刷新';
		metaRight.appendChild(liveDot);
		metaRight.appendChild(liveText);
		head.appendChild(legendWrap);
		head.appendChild(metaRight);

		if (scaleNote && scaleNote.wrap)
			scaleNote.wrap.classList.add('mf-rt-scale-hidden');

		overlay.appendChild(head);
		overlay.appendChild(canvasWrap);
		box.appendChild(overlay);

		var dark = isDark();
		var labelMap = extractLabelsAndStyleTable(statsTable, seriesIds, dark);
		var currentScale = detectScale(svg, 298);
		var currentTimeSec = 180;
		var hiddenState = {};
		var legendButtons = [];

		function getSeriesLabel(id) {
			return labelMap[id] || (SERIES_META[id] && SERIES_META[id].fallbackLabel) || id.toUpperCase();
		}

		function buildDatasets() {
			var curDark = isDark();
			return seriesIds.map(function(id, idx) {
				var color = getSeriesColor(id, idx, curDark);
				return {
					mfId: id,
					label: getSeriesLabel(id),
					data: [],
					hidden: !!hiddenState[id],
					borderColor: color,
					backgroundColor: function(context) {
						var c = context.chart;
						return createVerticalGradient(c.ctx, c.chartArea, color, curDark ? 0.26 : 0.20);
					},
					borderWidth: 2.1,
					fill: true,
					tension: 0.32,
					cubicInterpolationMode: 'monotone',
					pointRadius: 0,
					pointHoverRadius: 4.5,
					pointHoverBorderWidth: 2,
					pointHoverBackgroundColor: curDark ? '#1d2025' : '#ffffff',
					pointHoverBorderColor: color,
					spanGaps: true
				};
			});
		}

		function getChartThemeOptions() {
			var curDark = isDark();
			return {
				gridColor: curDark ? 'rgba(152, 162, 179, 0.12)' : 'rgba(15, 23, 42, 0.07)',
				tickColor: cssVar('--mf-muted', curDark ? '#98a2b3' : '#6e7781'),
				tooltipBg: curDark ? 'rgba(29, 32, 37, 0.96)' : 'rgba(255, 255, 255, 0.97)',
				tooltipBorder: cssVar('--mf-border', curDark ? '#2c313b' : '#e6eaf0'),
				tooltipTitle: cssVar('--mf-muted', curDark ? '#98a2b3' : '#6e7781'),
				tooltipBody: cssVar('--mf-ink', curDark ? '#eef1f5' : '#1f2328')
			};
		}

		var themeOpts = getChartThemeOptions();
		var chart = new window.Chart(canvas.getContext('2d'), {
			type: 'line',
			plugins: [crosshairPlugin],
			data: {
				labels: [],
				datasets: buildDatasets()
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				animation: false,
				interaction: { mode: 'index', intersect: false },
				layout: { padding: { top: 6, right: 6, bottom: 0, left: 0 } },
				plugins: {
					legend: { display: false },
					tooltip: {
						enabled: true,
						backgroundColor: themeOpts.tooltipBg,
						borderColor: themeOpts.tooltipBorder,
						borderWidth: 1,
						titleColor: themeOpts.tooltipTitle,
						bodyColor: themeOpts.tooltipBody,
						titleFont: { size: 11, weight: '600' },
						bodyFont: { size: 12, weight: '600' },
						padding: { top: 8, right: 11, bottom: 8, left: 11 },
						cornerRadius: 10,
						boxPadding: 5,
						usePointStyle: true,
						callbacks: {
							title: function(items) {
								if (!items || !items.length)
									return '';
								var sec = items[0].parsed ? items[0].parsed.x : null;
								if (sec != null && Number.isFinite(sec))
									return formatTimeAgo(-sec);
								return items[0].label || '';
							},
							label: function(ctx) {
								var val = ctx.parsed ? ctx.parsed.y : null;
								return ' ' + ctx.dataset.label + '：' + formatValue(val, currentScale);
							}
						}
					}
				},
				scales: {
					x: {
						type: 'linear',
						min: -180,
						max: 0,
						grid: {
							display: true,
							color: themeOpts.gridColor,
							drawTicks: false
						},
						border: { display: false },
						ticks: {
							color: themeOpts.tickColor,
							font: { size: 11 },
							padding: 8,
							stepSize: 60,
							callback: function(value) {
								return formatTimeAxis(-value);
							}
						}
					},
					y: {
						min: 0,
						suggestedMax: 1,
						grid: {
							color: themeOpts.gridColor,
							drawTicks: false
						},
						border: { display: false },
						ticks: {
							color: themeOpts.tickColor,
							font: { size: 11 },
							padding: 8,
							maxTicksLimit: 5,
							callback: function(value) {
								return formatAxisTick(value, currentScale);
							}
						}
					}
				}
			}
		});

		function renderLegendButtons() {
			var curDark = isDark();
			legendWrap.textContent = '';
			canvas.setAttribute('aria-label', seriesIds.map(getSeriesLabel).join('、') + '趋势');
			legendButtons = [];
			seriesIds.forEach(function(id, idx) {
				var color = getSeriesColor(id, idx, curDark);
				var btn = document.createElement('button');
				btn.type = 'button';
				btn.className = 'mf-rt-leg-btn' + (hiddenState[id] ? ' is-off' : '');
				btn.setAttribute('aria-pressed', String(!hiddenState[id]));
				if (window.maofanTooltip && typeof window.maofanTooltip.set === 'function')
					window.maofanTooltip.set(btn, '显示或隐藏曲线', 'top');
				else
					btn.setAttribute('data-mf-tooltip', '显示或隐藏曲线');

				var dot = document.createElement('span');
				dot.className = 'mf-rt-leg-dot';
				dot.style.background = color;

				var lbl = document.createElement('span');
				lbl.textContent = getSeriesLabel(id);

				btn.appendChild(dot);
				btn.appendChild(lbl);
				btn.addEventListener('click', function() {
					if (destroyed)
						return;
					hiddenState[id] = !hiddenState[id];
					btn.classList.toggle('is-off', !!hiddenState[id]);
					btn.setAttribute('aria-pressed', String(!hiddenState[id]));
					chart.setDatasetVisibility(idx, !hiddenState[id]);
					if (isVisible()) chart.update('none');
					else dirty = true;
				});
				legendWrap.appendChild(btn);
				legendButtons.push({ btn: btn, dot: dot, id: id, idx: idx });
			});
		}

		renderLegendButtons();

		var destroyed = false;
		var dirty = true;
		var themeDirty = false;
		var intersecting = true;
		var observers = [];
		var pendingFrame = null;
		var lastSvgSig = '';

		function getSvgSignature() {
			var parts = [];
			for (var i = 0; i < polylines.length; i++)
				parts.push(polylines[i].getAttribute('points') || '');
			var l75 = svg.querySelector('#label_75');
			var l50 = svg.querySelector('#label_50');
			var l25 = svg.querySelector('#label_25');
			parts.push(l75 ? l75.textContent : '');
			parts.push(l50 ? l50.textContent : '');
			parts.push(l25 ? l25.textContent : '');
			if (scaleNote && scaleNote.el)
				parts.push(scaleNote.el.textContent || '');
			return parts.join('|');
		}

		function detectBaselineHeight(fallbackH) {
			for (var i = 0; i < polylines.length; i++) {
				var s = (polylines[i].getAttribute('points') || '').trim();
				if (!s)
					continue;
				var first = s.split(/\s+/, 1)[0];
				var parts = first ? first.split(',') : [];
				if (parts.length >= 2) {
					var x0 = parseFloat(parts[0]);
					var y0 = parseFloat(parts[1]);
					if (x0 === 0 && Number.isFinite(y0) && y0 >= 100 && y0 <= 1000)
						return y0;
				}
			}
			return fallbackH;
		}

		function syncFromSvg() {
			pendingFrame = null;
			if (destroyed)
				return;
			if (!document.body.contains(svg)) {
				destroy();
				return;
			}
			if (!isVisible())
				return;
			dirty = false;
			if (themeDirty) {
				themeDirty = false;
				applyTheme();
			}
			chart.resize();
			var rect = svg.getBoundingClientRect();
			var svgW = Math.max(100, (box.offsetWidth || rect.width || svg.clientWidth || 600) - 2);
			var svgH = detectBaselineHeight(298);
			lastSvgSig = getSvgSignature();

			var captionTxt = scaleNote ? scaleNote.el.textContent.trim() : '';
			if (captionTxt)
				liveText.textContent = captionTxt.replace(/^\(|\)$/g, '').trim();

			currentScale = detectScale(svg, svgH);
			currentTimeSec = detectTimeWindowSec(svg, captionTxt);

			// Refresh labels once LuCI populates stats table
			var freshLabels = extractLabelsAndStyleTable(statsTable, seriesIds, isDark());
			var labelsChanged = false;
			seriesIds.forEach(function(id, idx) {
				if (freshLabels[id] && freshLabels[id] !== labelMap[id]) {
					labelMap[id] = freshLabels[id];
					chart.data.datasets[idx].label = freshLabels[id];
					labelsChanged = true;
				}
			});
			if (labelsChanged)
				renderLegendButtons();

			// Update X-axis bounds & step size
			var step = currentTimeSec >= 300 ? 60 : (currentTimeSec >= 120 ? 60 : 30);
			chart.options.scales.x.min = -currentTimeSec;
			chart.options.scales.x.max = 0;
			chart.options.scales.x.ticks.stepSize = step;

			// Update Y-axis bounds
			if (currentScale.isDbm) {
				chart.options.scales.y.min = Math.floor(currentScale.minVal / 10) * 10;
				chart.options.scales.y.max = Math.ceil(currentScale.maxVal / 10) * 10;
			} else {
				chart.options.scales.y.min = 0;
				chart.options.scales.y.max = currentScale.maxVal > 0 ? currentScale.maxVal : 1;
			}

			var parsedSeries = polylines.map(function(pl) {
				return parsePolylinePoints(pl.getAttribute('points'), svgH);
			});
			var maxPointX = svgW;
			parsedSeries.forEach(function(pts) {
				if (pts.length && pts[pts.length - 1].x > maxPointX)
					maxPointX = pts[pts.length - 1].x;
			});

			parsedSeries.forEach(function(rawPts, idx) {
				var mapped = [];
				for (var i = 0; i < rawPts.length; i++) {
					var ratio = Math.min(1, Math.max(0, rawPts[i].x / Math.max(1, maxPointX)));
					var secAgo = (1 - ratio) * currentTimeSec;
					var val = currentScale.yToValue(rawPts[i].y);
					mapped.push({ x: -secAgo, y: val });
				}
				chart.data.datasets[idx].data = mapped;
				chart.data.datasets[idx].pointRadius = mapped.length <= 2 ? 3 : 0;
			});

			chart.update('none');
		}

		function isVisible() {
			if (document.hidden || !intersecting || box.offsetWidth <= 0 || !box.getClientRects().length)
				return false;
			var style = getComputedStyle(box);
			return style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.display !== 'none';
		}

		function scheduleSync() {
			if (destroyed)
				return;
			dirty = true;
			if (pendingFrame !== null || !isVisible())
				return;
			pendingFrame = requestAnimationFrame(syncFromSvg);
		}

		var svgObserver = new MutationObserver(scheduleSync);
		observers.push(svgObserver);
		svgObserver.observe(svg, {
			attributes: true,
			attributeFilter: ['points', 'd'],
			childList: true,
			characterData: true,
			subtree: true
		});

		// Lightweight fallback poll in case any browser/LuCI update bypasses MutationObserver
		var fallbackTimer = setInterval(function() {
			if (!document.body.contains(svg)) {
				destroy();
				return;
			}
			if (!isVisible())
				return;
			if (dirty || getSvgSignature() !== lastSvgSig)
				scheduleSync();
		}, 1500);

		if (scaleNote && scaleNote.el) {
			var noteObserver = new MutationObserver(scheduleSync);
			observers.push(noteObserver);
			noteObserver.observe(scaleNote.el, {
				childList: true,
				characterData: true,
				subtree: true
			});
		}

		function applyTheme() {
			if (destroyed)
				return;
			if (!isVisible()) {
				themeDirty = true;
				dirty = true;
				return;
			}
			var curDark = isDark();
			var t = getChartThemeOptions();
			chart.options.scales.x.grid.color = t.gridColor;
			chart.options.scales.x.ticks.color = t.tickColor;
			chart.options.scales.y.grid.color = t.gridColor;
			chart.options.scales.y.ticks.color = t.tickColor;
			chart.options.plugins.tooltip.backgroundColor = t.tooltipBg;
			chart.options.plugins.tooltip.borderColor = t.tooltipBorder;
			chart.options.plugins.tooltip.titleColor = t.tooltipTitle;
			chart.options.plugins.tooltip.bodyColor = t.tooltipBody;

			chart.data.datasets.forEach(function(ds, idx) {
				var color = getSeriesColor(ds.mfId, idx, curDark);
				ds.borderColor = color;
				ds.pointHoverBorderColor = color;
				ds.pointHoverBackgroundColor = curDark ? '#1d2025' : '#ffffff';
				ds.backgroundColor = function(context) {
					var c = context.chart;
					return createVerticalGradient(c.ctx, c.chartArea, color, curDark ? 0.26 : 0.20);
				};
			});

			legendButtons.forEach(function(item) {
				item.dot.style.background = getSeriesColor(item.id, item.idx, curDark);
			});
			updateTableDotColors(statsTable, curDark);
			chart.update('none');
		}

		// Re-resize cleanly when hidden cbi-tabmenu tab becomes visible
		if (typeof ResizeObserver === 'function') {
			var resizeObserver = new ResizeObserver(scheduleSync);
			observers.push(resizeObserver);
			resizeObserver.observe(box);
		}
		if (typeof IntersectionObserver === 'function') {
			var intersectionObserver = new IntersectionObserver(function(entries) {
				if (destroyed)
					return;
				intersecting = entries[entries.length - 1].isIntersecting;
				if (intersecting)
					scheduleSync();
			});
			observers.push(intersectionObserver);
			intersectionObserver.observe(box);
		}

		function destroy() {
			if (destroyed)
				return;
			destroyed = true;
			observers.forEach(function(observer) { observer.disconnect(); });
			clearInterval(fallbackTimer);
			if (pendingFrame !== null)
				cancelAnimationFrame(pendingFrame);
			pendingFrame = null;
			chart.destroy();
			if (overlay.parentNode)
				overlay.parentNode.removeChild(overlay);
			svg.classList.remove('mf-rt-svg-live');
			box.classList.remove('mf-rt-stage-box');
			if (scaleNote && scaleNote.wrap)
				scaleNote.wrap.classList.remove('mf-rt-scale-hidden');
			delete svg._mfChartBound;
			var index = instances.indexOf(instance);
			if (index !== -1)
				instances.splice(index, 1);
		}

		var instance = {
			svg: svg,
			chart: chart,
			applyTheme: applyTheme,
			sync: scheduleSync,
			affectedBy: function(node) {
				if (node && node.nodeType !== 1) node = node.parentElement;
				return node && (node.contains(box) || svg.contains(node) ||
					(statsTable && statsTable.contains(node)) ||
					(scaleNote && scaleNote.el.contains(node)));
			},
			destroy: destroy
		};
		instances.push(instance);

		scheduleSync();
	}

	function discover(node) {
		if (!node || node.nodeType !== 1 || !document.body.contains(node) || node.closest('.mf-rt-overlay'))
			return;
		var ownerSvg = node.closest('svg');
		if (ownerSvg)
			enhanceRealtimeSvg(ownerSvg);
		var svgs = node.querySelectorAll('svg');
		for (var i = 0; i < svgs.length; i++)
			enhanceRealtimeSvg(svgs[i]);
	}

	function handleMutations(mutations, roots) {
		instances.slice().forEach(function(inst) {
			if (!document.body.contains(inst.svg))
				inst.destroy();
		});
		var candidates = [];
		function add(node) {
			if (node && node.nodeType === 1 && candidates.indexOf(node) === -1)
				candidates.push(node);
		}
		mutations.forEach(function(mutation) {
			if (mutation.type === 'childList') {
				Array.from(mutation.addedNodes || []).forEach(add);
				// A graph can become eligible when labels/polylines arrive later.
				var target = mutation.target;
				if (target && target.nodeType === 1)
					add(target.closest('svg'));
			} else {
				var element = mutation.target && (mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement);
				if (element)
					add(element.closest('svg'));
			}
		});
		// Records identify narrower subtrees than dispatcher roots (often maincontent).
		if (!mutations.length)
			(roots || []).forEach(add);
		candidates.filter(function(node) {
			return !candidates.some(function(other) { return other !== node && other.contains(node); });
		}).forEach(discover);
		instances.forEach(function(inst) {
			var affected = mutations.length ? mutations.some(function(mutation) {
				return inst.affectedBy(mutation.target);
			}) : (roots || []).some(inst.affectedBy);
			if (affected) inst.sync();
		});
	}

	var discoveryObserver = null;
	document.addEventListener('mf:luci-mutations', function(event) {
		if (discoveryObserver) {
			discoveryObserver.disconnect();
			discoveryObserver = null;
		}
		var detail = event.detail || {};
		handleMutations(Array.from(detail.mutations || []), detail.roots || []);
	});
	document.addEventListener('visibilitychange', function() {
		if (!document.hidden)
			instances.slice().forEach(function(inst) {
				if (document.body.contains(inst.svg)) inst.sync();
				else inst.destroy();
			});
	});

	// Standalone fallback; retire it as soon as the shell dispatcher is seen.
	if (typeof MutationObserver === 'function') {
		new MutationObserver(function() {
			instances.forEach(function(inst) { inst.applyTheme(); });
		}).observe(root, { attributes: true, attributeFilter: ['data-darkmode'] });
		if (document.body) {
			discoveryObserver = new MutationObserver(function(mutations) {
				handleMutations(mutations, []);
			});
			discoveryObserver.observe(document.body, { childList: true, subtree: true });
		}
	}

	discover(document.getElementById('maincontent') || document.body);
})();
