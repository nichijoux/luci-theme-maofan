'use strict';
'require baseclass';
'require maofan.core as core';
'require maofan.dom as dom';
'require maofan.network_features as networkFeatures';

var el = dom.el;
var add = dom.add;
var setText = dom.setText;

function formatUsedTotal(used, total) {
	var uStr = core.bytes(used);
	var tStr = core.bytes(total);
	var um = /^([0-9.]+)\s*(\S+)$/.exec(uStr);
	var tm = /^([0-9.]+)\s*(\S+)$/.exec(tStr);
	if (um && tm && um[2] === tm[2])
		return um[1] + ' / ' + tm[1] + ' ' + tm[2];
	return uStr + ' / ' + tStr;
}

// Reject inconsistent snapshots rather than showing invalid data as an empty resource.
function resourceUsage(total, available) {
	if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(available)
		|| available < 0 || available > total)
		return null;
	var used = total - available;
	return { total: total, available: available, used: used, percent: (used / total) * 100 };
}

function createResource(name, label) {
	var value = dom.svgNode('text', {
		'class': 'mf-resource-value', x: 32, y: 32,
		'text-anchor': 'middle', 'dominant-baseline': 'central'
	});
	var arc = dom.svgNode('circle', {
		'class': 'mf-resource-arc', cx: 32, cy: 32, r: 27,
		pathLength: 100, 'stroke-dasharray': '100 100',
		'stroke-dashoffset': 100, transform: 'rotate(-90 32 32)'
	});
	var ring = add(dom.svgNode('svg', {
		'class': 'mf-resource-ring', viewBox: '0 0 64 64', width: 56, height: 56,
		'aria-hidden': 'true', focusable: 'false'
	}), [
		dom.svgNode('circle', { 'class': 'mf-resource-track', cx: 32, cy: 32, r: 27 }),
		arc,
		value
	]);
	var detail = el('span', 'mf-resource-detail');
	var status = el('span', 'mf-resource-status');
	var item = add(el('div', 'mf-resource'), [
		ring,
		add(el('div', 'mf-resource-copy'), [
			el('span', 'mf-resource-name', label),
			el('span', 'mf-resource-caption', '已用 / 总计')
		]),
		detail,
		status
	]);
	item.setAttribute('role', 'img');
	item.setAttribute('data-resource', name);

	function update(usage, tone, warning) {
		var percent = usage ? usage.percent : null;
		var text = usage ? percent.toFixed(0) + '%' : '—';
		var description = usage
			? label + '：已用 ' + core.bytes(usage.used) + '，总计 ' + core.bytes(usage.total)
				+ '，使用率 ' + text + '，可用 ' + core.bytes(usage.available) + (warning ? '，' + warning : '')
			: label + '：数据不可用';
		item.className = 'mf-resource tone-' + (usage ? tone : 'unknown');
		item.setAttribute('aria-label', description);
		dom.setTooltip(item, description, 'top');
		setText(value, text);
		arc.setAttribute('stroke-dashoffset', usage ? (100 - percent).toFixed(3) : '100');
		// A rounded zero-length SVG stroke can leave a dot at 12 o'clock.
		arc.setAttribute('visibility', percent > 0 ? 'visible' : 'hidden');
		setText(detail, usage ? formatUsedTotal(usage.used, usage.total) : '数据不可用');
		setText(status, usage && warning ? warning : '');
		status.hidden = !usage || !warning;
	}

	update(null);
	return { el: item, update: update };
}

function create(heading, api, onFeaturesSaved) {
	var hwCard = el('section', 'mf-card mf-hw-card');

	var cpuPctEl = el('strong', 'mf-hw-pct', '—');
	var cpuSegs = [];
	var cpuSegBox = el('div', 'mf-cpu-segs');
	for (var ci = 0; ci < 6; ci++) {
		var seg = el('span', 'mf-cpu-seg');
		cpuSegs.push(seg);
		cpuSegBox.appendChild(seg);
	}
	var cpuSpecEl = el('span', 'mf-note mf-hw-right', '');
	var hwCpuRow = add(el('div', 'mf-hw-row mf-hw-metric-grid'), [
		el('span', 'mf-hw-label', 'CPU'),
		cpuPctEl,
		cpuSegBox,
		cpuSpecEl
	]);

	var memoryResource = createResource('memory', '内存');
	var storageResource = createResource('storage', '存储');
	var resources = add(el('div', 'mf-hw-resources'), [memoryResource.el, storageResource.el]);

	var tempGrid = el('div', 'mf-temp-grid');
	var hwTempBlock = add(el('div', 'mf-hw-row mf-hw-temp-grid'), [
		el('span', 'mf-hw-label', '温度'),
		tempGrid
	]);

	var featureControls = networkFeatures.create(api, function(features) {
		if (features) {
			featureControls.update(features);
			onFeaturesSaved(features);
		}
	});

	add(hwCard, [
		heading,
		hwCpuRow,
		resources,
		hwTempBlock,
		featureControls.el
	]);

	function update(s) {
		var prev = s._previous || null;
		var cpuVal = core.cpu(s.cpu, prev && prev.cpu);
		if (cpuVal == null && s.cpu_percent != null)
			cpuVal = s.cpu_percent;
		setText(cpuPctEl, cpuVal == null ? '—' : cpuVal.toFixed(0) + '%');
		var activeSegs = cpuVal == null ? 0 : Math.max(cpuVal > 0 ? 1 : 0, Math.round((cpuVal / 100) * cpuSegs.length));
		var cpuTone = cpuVal >= 80 ? 'danger' : (cpuVal >= 60 ? 'warn' : 'down');
		cpuSegs.forEach(function(seg, idx) {
			seg.className = 'mf-cpu-seg' + (idx < activeSegs ? (' is-on tone-' + cpuTone) : '');
		});
		var cpuSpecParts = [];
		if (s.cpu_cores) cpuSpecParts.push(s.cpu_cores + ' 核');
		if (s.cpu_freq_mhz) {
			cpuSpecParts.push(s.cpu_freq_mhz >= 1000
				? (s.cpu_freq_mhz / 1000).toFixed(1) + ' GHz'
				: s.cpu_freq_mhz + ' MHz');
		}
		setText(cpuSpecEl, cpuSpecParts.join(' · ') || '—');

		var memory = s.memory || {};
		var memAvail = memory.available == null ? memory.free : memory.available;
		var memUsage = resourceUsage(memory.total, memAvail);
		var memPct = memUsage ? memUsage.percent : null;
		memoryResource.update(memUsage, memPct >= 85 ? 'danger' : (memPct >= 70 ? 'warn' : 'normal'));

		var storage = s.storage || {};
		var storageUsage = null;
		if (Number.isFinite(storage.btotal) && storage.btotal > 0
			&& Number.isFinite(storage.bavail) && storage.bavail >= 0 && storage.bavail <= storage.btotal
			&& Number.isFinite(storage.frsize) && storage.frsize > 0)
			storageUsage = resourceUsage(storage.btotal * storage.frsize, storage.bavail * storage.frsize);
		var storageLow = storageUsage && storageUsage.available < 2 * 1048576;
		var storagePct = storageUsage ? storageUsage.percent : null;
		storageResource.update(storageUsage, storageLow ? 'danger' : (storagePct >= 80 ? 'warn' : 'normal'),
			storageLow ? '空间不足' : '');

		// Temperature display: 'grid' (default classic 2-col) or 'stack' (B-mode aligned with CPU/Mem/Storage)
		var tempLayout = (s.settings && s.settings.temp_layout === 'stack') ? 'stack' : 'grid';
		var temps = s.temperatures || { cpu: s.temperature, wifi: null, wifi_details: [] };
		var tempNodes = [];
		function makeTempGauge(gridLabel, stackLabel, val, tip) {
			var lvl = val >= 75 ? 'danger' : (val >= 62 ? 'warn' : 'ok');
			var pct = Math.max(8, Math.min(100, ((val - 20) / 70) * 100));
			var fill = el('div', 'mf-temp-fill');
			fill.style.clipPath = 'inset(0 ' + (100 - pct).toFixed(1) + '% 0 0 round 999px)';
			var gauge;
			if (tempLayout === 'stack') {
				gauge = add(el('div', 'mf-temp-gauge tone-' + lvl), [
					el('strong', 'mf-temp-v', val.toFixed(1) + '℃'),
					add(el('div', 'mf-temp-track'), [fill]),
					el('span', 'mf-temp-k', stackLabel)
				]);
			} else {
				gauge = add(el('div', 'mf-temp-gauge tone-' + lvl), [
					add(el('div', 'mf-temp-g-head'), [
						el('span', 'mf-temp-k', gridLabel),
						el('strong', 'mf-temp-v', val.toFixed(1) + '℃')
					]),
					add(el('div', 'mf-temp-track'), [fill])
				]);
			}
			if (tip) dom.setTooltip(gauge, tip, 'top');
			return gauge;
		}
		if (temps.cpu != null)
			tempNodes.push(makeTempGauge('CPU', 'CPU 核心', temps.cpu, 'CPU 传感器温度（健康区间 < 62℃）'));
		if (temps.wifi != null) {
			var wTip = (temps.wifi_details || []).map(function(d) {
				return d.band + ': ' + d.temp + '℃';
			}).join(' · ');
			tempNodes.push(makeTempGauge('Wi-Fi', 'Wi-Fi 射频', temps.wifi, (wTip ? (wTip + ' · ') : '') + '无线射频芯片温度'));
		}
		if (!tempNodes.length)
			tempNodes.push(el('span', 'mf-note', '此设备未提供温度'));
		hwCard.classList.toggle('is-temp-stack', tempLayout === 'stack');
		tempGrid.className = 'mf-temp-grid' + (tempLayout === 'stack' ? ' is-stack' : (tempNodes.length <= 1 ? ' is-single' : ''));
		tempGrid.replaceChildren.apply(tempGrid, tempNodes);

		featureControls.update(s.features);
	}

	return { el: hwCard, update: update };
}

return baseclass.extend({ create: create });
