'use strict';
'require baseclass';
'require maofan.dom as dom';
'require maofan.core as core';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;
var svgNode = dom.svgNode;

function formatHtmode(mode) {
	var s = String(mode || '').trim().toUpperCase();
	if (!s)
		return '';
	if (s === 'NOHT')
		return '基础模式 · 20 MHz';
	var m = s.match(/^(EHT|HE|VHT|HT)(\d+)/);
	if (m) {
		var genMap = { EHT: 'Wi-Fi 7', HE: 'Wi-Fi 6', VHT: 'Wi-Fi 5', HT: 'Wi-Fi 4' };
		return genMap[m[1]] + ' · ' + m[2] + ' MHz';
	}
	return mode;
}

function formatPortSpeed(speed, up) {
	if (!up)
		return '未连接';
	if (speed == null || speed <= 0)
		return '已连接';
	if (speed >= 10000)
		return (speed / 1000).toFixed(0) + 'G';
	if (speed >= 1000)
		return (speed % 1000 === 0 ? (speed / 1000).toFixed(0) : (speed / 1000).toFixed(1)) + 'G';
	return speed + 'M';
}

function createPortSvg(media) {
	var svg = svgNode('svg', { viewBox: '0 0 28 24', 'aria-hidden': 'true', class: 'mf-port-svg' });
	if (media === 'usb') {
		svg.appendChild(svgNode('line', { x1: 14, y1: 19.5, x2: 14, y2: 5.5, stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
		svg.appendChild(svgNode('path', { d: 'M11.5 7.5L14 4.5l2.5 3', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
		svg.appendChild(svgNode('path', { d: 'M14 15.5l-5-3.2V9.8', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
		svg.appendChild(svgNode('circle', { cx: 9, cy: 9, r: 1.6, fill: 'currentColor' }));
		svg.appendChild(svgNode('path', { d: 'M14 13.5l5-2.6V9.2', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
		svg.appendChild(svgNode('rect', { x: 17.5, y: 7.4, width: 3, height: 3, rx: 0.6, fill: 'currentColor' }));
		svg.appendChild(svgNode('circle', { cx: 14, cy: 19.5, r: 2, fill: 'currentColor' }));
	} else if (media === 'sfp') {
		svg.appendChild(svgNode('rect', { x: 2, y: 4, width: 24, height: 16, rx: 2.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 }));
		svg.appendChild(svgNode('rect', { x: 6, y: 8, width: 6, height: 8, rx: 1, fill: 'currentColor', opacity: '0.85' }));
		svg.appendChild(svgNode('rect', { x: 16, y: 8, width: 6, height: 8, rx: 1, fill: 'currentColor', opacity: '0.85' }));
		svg.appendChild(svgNode('line', { x1: 14, y1: 5, x2: 14, y2: 19, stroke: 'currentColor', 'stroke-width': 1.3, opacity: '0.5' }));
	} else {
		svg.appendChild(svgNode('path', {
			d: 'M4 5.5C4 4.4 4.9 3.5 6 3.5h16c1.1 0 2 .9 2 2v10c0 1.1-.9 2-2 2h-3.5l-1.5 2.5h-6L9.5 17.5H6c-1.1 0-2-.9-2-2v-10z',
			fill: 'none',
			stroke: 'currentColor',
			'stroke-width': 1.8,
			'stroke-linejoin': 'round'
		}));
		[8.5, 11.5, 14.5, 17.5, 19.5].forEach(function(px) {
			svg.appendChild(svgNode('line', { x1: px, y1: 6.5, x2: px, y2: 11, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }));
		});
	}
	return svg;
}

function create(ui, callbacks) {
	var lastPortsSig = null;
	var lastRadiosSig = null;
	var onSelectBand = callbacks && typeof callbacks.onSelectBand === 'function' ? callbacks.onSelectBand : null;
	function makePortNode(p, isWide) {
		var up = !!p.up;
		var isUsb = p.media === 'usb';
		var slow = !isUsb && up && p.speed > 0 && p.speed <= 100;
		var item = el('div', 'mf-port-item ' + (up ? 'is-up' : 'is-down') + (slow ? ' is-slow' : '') + (isWide ? ' is-wide' : ''));
		var iconBox = el('div', 'mf-port-icon');
		iconBox.appendChild(createPortSvg(p.media));
		if (p.role === 'wan')
			iconBox.appendChild(el('span', 'mf-port-wan-badge', 'W'));
		var label = p.label || p.name;
		var duplexText = p.duplex === 'full' ? '全双工' : (p.duplex === 'half' ? '半双工' : '');
		var speedText = isUsb
			? (up ? (p.usb_gen || '已连接') : '未连接')
			: (isWide && up && p.speed > 0
				? (formatPortSpeed(p.speed, up) + (duplexText ? (' · ' + duplexText) : ''))
				: formatPortSpeed(p.speed, up));
		if (isUsb) {
			dom.setTooltip(item, label + ' · ' + (up ? ('已连接 · ' + (p.product || 'USB 设备')) : '未插入设备'), 'top');
		} else {
			dom.setTooltip(item, label + ' (' + p.name + ') · ' + (up ? '已连接' : '未连接') +
				(p.speed > 0 ? (' · ' + p.speed + ' Mbps') : '') +
				(duplexText ? (' · ' + duplexText) : ''), 'top');
		}
		if (isWide) {
			add(item, [
				iconBox,
				add(el('div', 'mf-port-meta'), [
					el('span', 'mf-port-name', label),
					el('span', 'mf-port-speed', speedText)
				])
			]);
		} else {
			add(item, [
				iconBox,
				el('span', 'mf-port-name', label),
				el('span', 'mf-port-speed', speedText)
			]);
		}
		return item;
	}

	function updatePorts(ports, usbPorts) {
		var sig = JSON.stringify([ports || [], usbPorts || []].map(function(list) {
			return list.map(function(p) {
				return [p.name, p.label, p.media, p.role, !!p.up, p.speed, p.duplex, p.usb_gen, p.product];
			});
		}));
		if (sig === lastPortsSig) return;
		lastPortsSig = sig;
		var ethList = ports || [];
		var usbList = usbPorts || [];
		var total = ethList.length + usbList.length;
		if (!total) {
			ui.portsCard.style.display = 'none';
			return;
		}
		ui.portsCard.style.display = '';
		var upCnt = ethList.filter(function(p) { return p.up; }).length +
			usbList.filter(function(p) { return p.up; }).length;
		setText(ui.portsActivePill, '已连接 ' + upCnt + ' / ' + total);

		var isWide = total <= 6;
		ui.hwPortsRow.classList.toggle('is-wide', isWide);

		if (isWide) {
			ui.portsDivider.style.display = 'none';
			ui.usbStripEl.style.display = 'none';
			var allNodes = ethList.concat(usbList).map(function(p) { return makePortNode(p, true); });
			ui.ethStripEl.replaceChildren.apply(ui.ethStripEl, allNodes);
		} else {
			ui.ethStripEl.replaceChildren.apply(ui.ethStripEl, ethList.map(function(p) { return makePortNode(p, false); }));
			if (usbList.length) {
				ui.portsDivider.style.display = '';
				ui.usbStripEl.style.display = '';
				ui.usbStripEl.replaceChildren.apply(ui.usbStripEl, usbList.map(function(p) { return makePortNode(p, false); }));
			} else {
				ui.portsDivider.style.display = 'none';
				ui.usbStripEl.style.display = 'none';
			}
		}
	}

	function updateRadios(radios, activeBand) {
		var sig = JSON.stringify((radios || []).map(function(r) {
			return [r.ssid, r.band, r.channel, r.htmode, r.encryption, r.clients || 0];
		})) + '|' + String(activeBand || '');
		if (sig === lastRadiosSig) return;
		lastRadiosSig = sig;
		var list = radios || [];
		if (!list.length) {
			ui.wifiCard.style.display = 'none';
			ui.quickCard.style.display = '';
			return;
		}
		ui.wifiCard.style.display = '';
		ui.quickCard.style.display = 'none';
		var rows = list.map(function(r) {
			var is5g = r.band === '5 GHz';
			var is6g = r.band === '6 GHz';
			var isSelected = !!activeBand && activeBand === r.band;
			var badge = el('span', 'mf-badge-sm ' + (is6g ? 'info' : (is5g ? 'info' : 'ok')), is6g ? '6G' : (is5g ? '5G' : '2.4G'));
			var subParts = [];
			if (r.channel != null) subParts.push('信道 ' + r.channel);
			if (r.htmode) subParts.push(formatHtmode(r.htmode));
			var ssidLine = add(el('div', 'mf-wifi-ssid-row'), [
				el('strong', 'mf-wifi-ssid', r.ssid),
				r.encryption ? el('span', 'mf-wifi-enc' + (r.encryption === '无加密' ? ' is-open' : ''), r.encryption) : null
			]);
			var mid = add(el('div', 'mf-wifi-mid'), [
				ssidLine,
				el('span', 'mf-note', subParts.join(' · ') || r.band)
			]);
			var cnt = el('span', 'mf-wifi-cnt', (r.clients || 0) + ' 台');
			var row = add(el(onSelectBand ? 'button' : 'div', 'mf-wifi-row' + (onSelectBand ? ' is-clickable' : '') + (isSelected ? ' is-active' : '')), [badge, mid, cnt]);
			if (onSelectBand) {
				row.type = 'button';
				row.setAttribute('aria-pressed', String(isSelected));
				dom.setTooltip(row, isSelected ? ('点击取消按 ' + r.band + ' 筛选客户端') : ('点击筛选 ' + r.band + ' 客户端'), 'top');
				row.onclick = function() { onSelectBand(isSelected ? '' : r.band); };
			}
			return row;
		});
		ui.wifiListEl.replaceChildren.apply(ui.wifiListEl, rows);
	}

	// Readouts and axes always describe the same time window and units.
	function updateTraffic(mode, samples, stats, rates, wans, uplink) {
		Object.keys(ui.trafficViewBtns).forEach(function(key) {
			dom.setPressed(ui.trafficViewBtns[key], mode === key);
		});
		var live = mode === '15m';
		var rows = stats && (mode === 'today' ? stats.hourly : stats.daily);
		var hasTotals = Array.isArray(rows) && rows.length === (mode === 'today' ? 24 : 7);
		var total = 0;
		function render(metric, key, index, label, description) {
			var parts;
			var details = [];
			if (live) {
				parts = core.rateParts(rates[key]);
				if (wans.total > 1) {
					wans.list.forEach(function(w) {
						details.push((w.label || w.name) + ' ' + (w.up ? core.rate(w.rate && w.rate[key]) : '离线'));
					});
				}
			} else {
				var bytes = hasTotals ? rows.reduce(function(sum, pair) {
					return sum + (pair && Number(pair[index]) || 0);
				}, 0) : null;
				total += bytes || 0;
				var value = core.bytes(bytes).split(' ');
				parts = { num: value[0], unit: value[1] || '' };
			}
			setText(metric.label, label + (live ? '速率' : '流量'));
			setText(metric.num, parts.num);
			setText(metric.unit, parts.unit);
			setText(metric.note, details.join(' · '));
			dom.setTooltip(metric.el, live ? (details.join('\n') || description) : '');
		}
		render(ui.down, 'rx', 0, '下载', uplink.rxNote);
		render(ui.up, 'tx', 1, '上传', uplink.txNote);
		setText(ui.trafficTitle, live ? '实时流量' : (mode === 'today' ? '今日流量' : '近 7 天流量'));
		setText(ui.trafficSubEl, !live && hasTotals ? '共 ' + core.bytes(total) : '');
		if (live)
			ui.chart.update(samples, 900);
		else
			ui.chart.updateBars(mode, stats);
	}

	return { updatePorts: updatePorts, updateRadios: updateRadios, updateTraffic: updateTraffic };
}

return baseclass.extend({ create: create });
