'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';

// Keep occupied slots on each sample. New nodes fill vacancies; only an explicit
// reset ranks the complete set again, so a busy target cannot displace a watched one.
function stableSlots(previous, candidates, limit, reset, metric) {
	var slots = reset ? [] : previous.slice(0, limit);
	if (slots.length) {
		var live = new Set();
		for (var i = 0; i < candidates.length; i++) live.add(candidates[i].key);
		slots = slots.map(function(key) { return live.has(key) ? key : null; });
	}
	var used = new Set(slots.filter(Boolean));
	if (used.size === limit || used.size === candidates.length) return slots;
	var ranked = candidates.slice().sort(function(a, b) {
		return score(b, metric) - score(a, metric) || b.count - a.count || a.key.localeCompare(b.key);
	});
	for (var j = 0; j < ranked.length && used.size < limit; j++) {
		var key = ranked[j].key;
		if (used.has(key)) continue;
		var vacant = slots.indexOf(null);
		if (vacant >= 0) slots[vacant] = key;
		else slots.push(key);
		used.add(key);
	}
	return slots;
}

function score(item, metric) {
	if (metric === 'count') return item.count || 0;
	if (metric === 'bytes') return item.bytes || 0;
	return (item.rx_rate || 0) + (item.tx_rate || 0);
}

function channels(edge) {
	var result = [];
	if (edge.rx_rate > 0) result.push({ kind: 'down', value: edge.rx_rate, text: '↓ ' + core.rate(edge.rx_rate) });
	if (edge.tx_rate > 0) result.push({ kind: 'up', value: edge.tx_rate, text: '↑ ' + core.rate(edge.tx_rate) });
	if (edge.connecting > 0) result.push({ kind: 'connecting', value: edge.connecting, text: '连接中 ×' + edge.connecting });
	if (edge.closing > 0) result.push({ kind: 'closing', value: edge.closing, text: '' });
	if (!result.length || (edge.established > 0 && !(edge.rx_rate > 0 || edge.tx_rate > 0)))
		result.push({ kind: 'idle', value: edge.established || edge.count, text: '' });
	return result;
}

function status(item) {
	if (item.rx_rate > 0) return 'down';
	if (item.tx_rate > 0) return 'up';
	if (item.connecting > 0) return 'connecting';
	if (item.established > 0) return 'idle';
	return item.closing > 0 ? 'closing' : 'idle';
}

var ROW_PITCH = 58;
var NODE_HALF = 26;
var TOP_PAD = 28;

function slotY(index, count, rows) {
	var total = rows * ROW_PITCH;
	var span = Math.min(total, Math.max(count * 130, 260));
	return TOP_PAD + (index + 0.5) * (span / Math.max(1, count));
}

function widthFor(value, max) {
	return 1.2 + 5.8 * Math.sqrt(Math.max(0, value) / Math.max(1, max));
}

function rateText(item, graph) {
	if (graph.accounting === false) return '速率不可用';
	if (graph.sampled === false) return '速率采样中';
	if (item.rx_rate == null && item.tx_rate == null) return '速率不可用';
	return '↓ ' + core.rate(item.rx_rate) + '  ↑ ' + core.rate(item.tx_rate);
}

function create(helpers, select) {
	var el = dom.el, add = dom.add, svg = dom.svgNode;
	var root = el('div', 'mf-cg');
	var hint = el('div', 'mf-cg-hint', '选择设备筛选，选择目标查看明细');
	var viewport = el('div', 'mf-cg-viewport');
	viewport.tabIndex = 0;
	viewport.setAttribute('aria-label', '连接关系图，可滚动查看全部节点');
	var scene = el('div', 'mf-cg-scene');
	var links = svg('svg', { 'class': 'mf-cg-links', 'aria-label': '终端与目标之间的连接' });
	var labelLayer = el('div', 'mf-cg-labels');
	labelLayer.setAttribute('aria-hidden', 'true');
	var leftLabel = el('span', 'mf-cg-column mf-cg-column-source', '设备');
	var rightLabel = el('span', 'mf-cg-column mf-cg-column-target', '目标');
	add(scene, [links, labelLayer, leftLabel, rightLabel]);
	viewport.appendChild(scene);
	var empty = el('div', 'mf-cg-empty');
	empty.hidden = true;
	viewport.appendChild(empty);
	var legend = el('div', 'mf-cg-legend');
	[['down', '下载'], ['up', '上传'], ['idle', '空闲'], ['connecting', '连接中'], ['closing', '等待关闭']].forEach(function(item) {
		legend.appendChild(add(el('span', 'mf-cg-legend-item'), [el('i', 'mf-cg-swatch is-' + item[0]), el('span', '', item[1])]));
	});
	var widthNote = el('span', 'mf-cg-width-note');
	legend.appendChild(widthNote);
	var summary = el('div', 'mf-cg-summary');
	var zoom = el('button', 'mf-cg-zoom', '详细视图');
	zoom.type = 'button';
	zoom.setAttribute('aria-pressed', 'false');
	zoom.onclick = function() {
		var detailed = viewport.classList.toggle('is-detailed');
		zoom.setAttribute('aria-pressed', String(detailed));
		dom.setText(zoom, detailed ? '适应宽度' : '详细视图');
		viewport.scrollLeft = 0;
		syncSide();
	};
	var jump = el('button', 'mf-cg-jump', '查看目标 →');
	jump.type = 'button';
	var targetSide = false;
	function syncSide() {
		var next = viewport.scrollLeft > (viewport.scrollWidth - viewport.clientWidth) / 2;
		if (targetSide === next) return;
		targetSide = next;
		dom.setText(jump, next ? '← 查看设备' : '查看目标 →');
	}
	jump.onclick = function() {
		var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		viewport.scrollTo({ left: targetSide ? 0 : viewport.scrollWidth, behavior: reduced ? 'auto' : 'smooth' });
	};
	viewport.addEventListener('scroll', syncSide, { passive: true });
	add(root, [add(el('div', 'mf-cg-guide'), [hint, jump, zoom]), viewport, add(el('div', 'mf-cg-bottom'), [legend, summary])]);
	var sourceSlots = [], targetSlots = [];
	var nodes = new Map(), paths = new Map();
	var focus = null;
	var defaultHint = hint.textContent;

	function highlight(value) {
		var previous = focus;
		focus = value;
		if (!previous && !value) {
			dom.setText(hint, scene.hidden ? '' : defaultHint);
			return;
		}
		var connected = new Set();
		paths.forEach(function(record) {
			var e = record.edge;
			var active = !value || (value.source && value.target ? e.source === value.source && e.target === value.target
				: value.source ? e.source === value.source : e.target === value.target);
			if (value && active) {
				connected.add('s:' + e.source);
				connected.add('t:' + e.target);
			}
			record.group.classList.toggle('is-dimmed', !active);
			record.group.classList.toggle('is-highlighted', !!value && active);
			record.parts.forEach(function(part) {
				part.tag.classList.toggle('is-dimmed', !active);
				part.tag.classList.toggle('is-highlighted', !!value && active);
			});
		});
		nodes.forEach(function(node, key) {
			node.classList.toggle('is-dimmed', !!value && !connected.has(key));
			node.classList.toggle('is-highlighted', !!value && connected.has(key));
		});
		dom.setText(hint, value ? value.detail : scene.hidden ? '' : defaultHint);
	}

	function bind(node, value, activate) {
		if (focus && focus.source === value.source && focus.target === value.target) focus = value;
		node.onpointerenter = function() { highlight(value); };
		node.onpointerleave = function() { if (document.activeElement !== node) highlight(null); };
		node.onfocus = function() { highlight(value); };
		node.onblur = function() { highlight(null); };
		node.onclick = activate;
	}

	function draw(graph, metric, reset) {
		var devices = graph.devices || [], targets = graph.targets || [], edges = graph.edges || [];
		var bySource = new Map(devices.map(function(n) { return [n.key, n]; }));
		var byTarget = new Map(targets.map(function(n) { return [n.key, n]; }));
		sourceSlots = stableSlots(sourceSlots, devices, 8, reset, metric);
		var visibleSources = new Set(sourceSlots.filter(Boolean));
		var possibleTargets = new Set(edges.filter(function(e) { return visibleSources.has(e.source); }).map(function(e) { return e.target; }));
		targetSlots = stableSlots(targetSlots, targets.filter(function(t) { return possibleTargets.has(t.key); }), 12, reset, metric);
		var visibleTargets = new Set(targetSlots.filter(Boolean));
		var visibleEdges = edges.filter(function(e) { return visibleSources.has(e.source) && visibleTargets.has(e.target); });
		var rows = Math.max(sourceSlots.length, targetSlots.length, 4);
		var height = TOP_PAD + rows * ROW_PITCH + 8;
		scene.style.height = height + 'px';
		links.setAttribute('viewBox', '0 0 1000 ' + height);
		links.setAttribute('preserveAspectRatio', 'none');
		empty.hidden = visibleEdges.length > 0;
		scene.hidden = !visibleEdges.length;
		jump.hidden = zoom.hidden = scene.hidden;
		if (reset) viewport.scrollTop = 0;
		dom.setText(empty, '暂无连接，请调整筛选范围。');
		var liveNodes = new Set(), livePaths = new Set();

		function nodeAt(item, index, source, slots) {
			if (!item) return;
			var key = (source ? 's:' : 't:') + item.key;
			liveNodes.add(key);
			var node = nodes.get(key);
			if (!node) {
				node = el('button', 'mf-cg-node ' + (source ? 'is-source' : 'is-target'));
				node.type = 'button';
				nodes.set(key, node);
				scene.appendChild(node);
			}
			var y = slotY(index, slots.length, rows);
			node.style.top = (y - NODE_HALF) + 'px';
			node.dataset.key = item.key;
			node.dataset.status = status(item);
			var title = source ? (item.name || item.ip || item.key) : (item.label || item.ip || item.key);
			var protocols = (item.protocols || []).join(' / ');
			var description = source ? (item.ip || '') + ' · ' + item.count + ' 条连接'
				: (protocols || '其他协议') + ' · ' + item.count + ' 条 · ' + (item.device_count || 1) + ' 台设备';
			var rates = rateText(item, graph);
			var detail = title + ' · ' + description + ' · ' + rates + ' · ' +
				(graph.accounting === false ? '流量不可用' : '当前连接流量 ' + core.bytes(item.bytes || 0));
			var compactMeta = item.ip;
			if (!source) {
				var kinds = Array.from(new Set((item.protocols || []).map(function(name) {
					return String(name).split(/[:\s]/)[0];
				})));
				compactMeta = kinds.slice(0, 2).join(' / ') + (kinds.length > 2 ? ' +' + (kinds.length - 2) : '');
			}
			if (!node._mfContent) {
				node._mfContent = add(el('span', 'mf-cg-node-content'), [
					el('strong', 'mf-cg-node-title'), el('span', 'mf-cg-node-meta'), el('span', 'mf-cg-node-rate'),
					el('span', 'mf-cg-compact'), el('span', 'mf-cg-compact')
				]);
				node.appendChild(node._mfContent);
			}
			var fields = node._mfContent.children;
			dom.setText(fields[0], title);
			dom.setText(fields[1], description);
			dom.setText(fields[2], rates);
			dom.setText(fields[3], compactMeta && compactMeta !== title ? compactMeta : '');
			dom.setText(fields[4], (item.count || 0) + ' 条连接');
			if (source) {
				var icon = item.icon || (item.is_router ? 'router' : helpers.guessIcon(title));
				if (node._mfIcon !== icon) {
					if (node.firstChild !== node._mfContent) node.firstChild.remove();
					node.insertBefore(helpers.icon(icon, 'mf-cg-node-icon'), node._mfContent);
					node._mfIcon = icon;
				}
			}
			dom.setTooltip(node, detail, 'top');
			node.setAttribute('aria-label', detail + (source ? '，点击筛选此终端' : '，点击查看连接列表'));
			bind(node, source ? { source: item.key, detail: detail } : { target: item.key, detail: detail }, function() {
				select(source ? { ip: item.key } : { target: item.key, list: true });
			});
		}
		sourceSlots.forEach(function(key, i) { nodeAt(bySource.get(key), i, true, sourceSlots); });
		targetSlots.forEach(function(key, i) { nodeAt(byTarget.get(key), i, false, targetSlots); });
		nodes.forEach(function(node, key) { if (!liveNodes.has(key)) { node.remove(); nodes.delete(key); } });

		var maxScore = Math.max.apply(null, [1].concat(visibleEdges.map(function(e) { return score(e, metric); })));
		var labels = [];
		visibleEdges.forEach(function(edge) {
			var sy = slotY(sourceSlots.indexOf(edge.source), sourceSlots.length, rows);
			var ty = slotY(targetSlots.indexOf(edge.target), targetSlots.length, rows);
			var detail = ((bySource.get(edge.source) || {}).name || edge.source) + ' → '
				+ ((byTarget.get(edge.target) || {}).label || edge.target) + ' · ' + edge.count + ' 条连接 · '
				+ rateText(edge, graph) + ' · ' + (graph.accounting === false ? '流量不可用' : '当前连接流量 ' + core.bytes(edge.bytes || 0))
				+ ' · 已建立 ' + (edge.established || 0) + ' / 连接中 ' + (edge.connecting || 0) + ' / 等待关闭 ' + (edge.closing || 0);
			// All channels drill down to the same pair. Keep one focusable
			// element even when rates change or a channel disappears.
			var key = edge.key || JSON.stringify([edge.source, edge.target]);
			livePaths.add(key);
			var record = paths.get(key);
			if (!record) {
				var group = svg('g', { 'class': 'mf-cg-relation', tabindex: '0', role: 'button' });
				var title = group.appendChild(svg('title'));
				links.appendChild(group);
				group.onkeydown = function(event) {
					if (event.key === 'Enter' || event.key === ' ') {
						event.preventDefault();
						group.onclick();
					}
				};
				record = { group: group, title: title, parts: [] };
				paths.set(key, record);
			}
			record.edge = edge;
			record.group.setAttribute('aria-label', detail + '，点击查看连接列表');
			dom.setText(record.title, detail);
			bind(record.group, { source: edge.source, target: edge.target, detail: detail }, function() {
				select({ ip: edge.source, target: edge.target, list: true });
			});

			var parts = channels(edge);
			while (record.parts.length > parts.length) {
				var stale = record.parts.pop();
				stale.group.remove();
				stale.tag.remove();
			}
			parts.forEach(function(part, index) {
				var channel = record.parts[index];
				if (!channel) {
					var line = svg('path', { 'class': 'mf-cg-line', fill: 'none' });
					var hit = svg('path', { 'class': 'mf-cg-hit', fill: 'none', 'stroke-width': '16' });
					var tag = labelLayer.appendChild(el('span'));
					var layer = record.group.appendChild(add(svg('g'), [line, hit]));
					channel = record.parts[index] = { group: layer, line: line, hit: hit, tag: tag };
				}
				if (channel.kind !== part.kind) {
					channel.kind = part.kind;
					channel.group.setAttribute('class', 'mf-cg-edge is-' + part.kind);
					channel.tag.className = 'mf-cg-tag is-' + part.kind;
				}
				var offset = (index - (parts.length - 1) / 2) * 5;
				var d = 'M 242 ' + (sy + offset) + ' C 445 ' + (sy + offset) + ', 555 ' + (ty + offset) + ', 758 ' + (ty + offset);
				if (channel.path !== d) {
					channel.path = d;
					channel.line.setAttribute('d', d);
					channel.hit.setAttribute('d', d);
				}
				channel.line.setAttribute('stroke-width', widthFor(metric === 'rate' ?
					(part.kind === 'down' || part.kind === 'up' ? part.value : 0) : score(edge, metric), maxScore));
				channel.tag.style.display = 'none';
				if (part.text) labels.push({ record: channel, text: part.text, y: (sy + ty) / 2 + offset, value: part.value });
			});
		});
		paths.forEach(function(record, key) {
			if (livePaths.has(key)) return;
			record.group.remove();
			record.parts.forEach(function(part) { part.tag.remove(); });
			paths.delete(key);
		});
		var occupied = [];
		labels.sort(function(a, b) { return b.value - a.value; }).forEach(function(label) {
			if (occupied.length >= 6 || occupied.some(function(y) { return Math.abs(y - label.y) < 26; })) return;
			occupied.push(label.y);
			label.record.tag.style.display = '';
			label.record.tag.style.top = label.y + 'px';
			dom.setText(label.record.tag, label.text);
		});
		dom.setText(widthNote, '线宽=' + ({ rate: '实时速率', count: '连接数', bytes: '流量' })[metric]);
		var foldedTargets = Math.max(0, (graph.target_count || targets.length) - visibleTargets.size);
		var foldedDevices = Math.max(0, (graph.device_count || devices.length) - visibleSources.size);
		var note = visibleSources.size + ' 台设备，' + visibleTargets.size + ' 个目标';
		if (foldedDevices) note += ' · 折叠其余 ' + foldedDevices + ' 台设备';
		if (foldedTargets) note += ' · 折叠其余 ' + foldedTargets + ' 个目标';
		if (graph.ignored) note += ' · 已忽略组播/回环 ' + graph.ignored + ' 条';
		if (graph.excluded) note += ' · 已过滤内网 ' + graph.excluded + ' 条';
		if (graph.omitted_flows || graph.omitted) note += ' · 达到聚合上限，省略 ' + (graph.omitted_flows || graph.omitted) + ' 条连接';
		dom.setText(summary, note);
		var present = focus && visibleEdges.some(function(edge) {
			return (!focus.source || edge.source === focus.source) && (!focus.target || edge.target === focus.target);
		});
		highlight(present ? focus : null);
	}

	function unavailable(message) {
		highlight(null);
		scene.hidden = true;
		jump.hidden = zoom.hidden = true;
		empty.hidden = false;
		dom.setText(hint, '');
		dom.setText(empty, message || '当前数据服务暂不支持关系图，请升级 maofan-data 后刷新，或切换连接列表。');
		dom.setText(summary, '关系图数据不可用');
	}

	return { root: root, draw: draw, unavailable: unavailable, reset: function() { sourceSlots = []; targetSlots = []; viewport.scrollLeft = 0; viewport.scrollTop = 0; highlight(null); } };
}

return baseclass.extend({ create: create, stableSlots: stableSlots, channels: channels, widthFor: widthFor, slotY: slotY });
